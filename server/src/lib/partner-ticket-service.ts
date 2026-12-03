// Database work for the Lead To Deal partner ticket API; every read is scoped to project + tenant.
import { COMMENT_SENDER_TYPES, PRIORITY, ROLES, STATUS } from "@tms/core";
import prisma from "./prisma.js";
import { sendNewTicketNotificationEmail } from "./mailer.js";
import { WorkError } from "./staff-ticket-service.js";
import {
  LEAD_TO_DEAL_PROJECT, toPartnerComment, toPartnerSummary,
  type PartnerCommentInput, type PartnerCreateTicketInput, type PartnerTicketComment,
  type PartnerTicketDetail, type PartnerTicketSummary,
} from "./partner-tickets.js";

const SUMMARY_SELECT = {
  ticketId: true, title: true, type: true, priority: true, status: true, createdAt: true, updatedAt: true,
} as const;

const COMMENT_SELECT = { id: true, content: true, senderType: true, createdAt: true } as const;

/** The tenant filter every partner read goes through: another tenant's ticket simply does not exist. */
function tenantTicket(ticketId: string, tenantId: string) {
  return { ticketId, project: LEAD_TO_DEAL_PROJECT, tenantId };
}

/**
 * Create a ticket for a partner tenant. Owner is the first ADMIN (as POST /tickets/wisework);
 * the TKT-NNNN number is allocated under the same advisory lock the other creation paths take.
 */
export async function createPartnerTicket(input: PartnerCreateTicketInput): Promise<PartnerTicketSummary> {
  const admin = await prisma.user.findFirst({ where: { role: ROLES.ADMIN }, select: { id: true, email: true } });
  if (!admin) throw new WorkError(500, "No admin user found");

  let created;
  try {
    created = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(726428)`;
      const [number] = await tx.$queryRaw<Array<{ next: number }>>`
        SELECT COALESCE(MAX(SUBSTRING("ticketId" FROM 5)::integer), 0) + 1 AS next
        FROM tickets WHERE "ticketId" ~ '^TKT-[0-9]+$'`;
      return tx.ticket.create({
        data: {
          ticketId:    `TKT-${String(number.next).padStart(4, "0")}`,
          title:       input.subject,
          description: input.description,
          type:        input.type,
          priority:    PRIORITY.MEDIUM,
          status:      STATUS.UN_ASSIGNED,
          project:     LEAD_TO_DEAL_PROJECT,
          senderName:  input.name,
          senderEmail: input.email,
          tenantId:    input.tenantId,
          tenantName:  input.tenantName,
          createdById: admin.id,
        },
        select: SUMMARY_SELECT,
      });
    });
  } catch (err: unknown) {
    if ((err as { code?: string })?.code === "P2002") throw new WorkError(409, "Ticket creation conflict — please retry");
    throw err;
  }

  if (admin.email) {
    void sendNewTicketNotificationEmail({
      adminEmail:   admin.email,
      ticketId:     created.ticketId,
      customerName: input.name,
      title:        input.subject,
      source:       `${LEAD_TO_DEAL_PROJECT} (${input.tenantName.replace(/[\r\n]+/g, " ")})`,
    }).catch((err) => console.error("[mailer] new-ticket-notify failed:", err));
  }
  return toPartnerSummary(created);
}

export async function listPartnerTickets(tenantId: string, page: number, pageSize: number) {
  const where = { project: LEAD_TO_DEAL_PROJECT, tenantId };
  const [rows, total] = await Promise.all([
    prisma.ticket.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { ticketId: "desc" }],
      skip:    (page - 1) * pageSize,
      take:    pageSize,
      select:  SUMMARY_SELECT,
    }),
    prisma.ticket.count({ where }),
  ]);
  return { data: rows.map(toPartnerSummary), total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
}

/** Ticket with its customer-visible thread; internal notes never leave Right Tracker. Null if not this tenant's. */
export async function getPartnerTicket(ticketId: string, tenantId: string): Promise<PartnerTicketDetail | null> {
  const ticket = await prisma.ticket.findFirst({
    where:  tenantTicket(ticketId, tenantId),
    select: {
      ...SUMMARY_SELECT,
      description: true,
      senderName:  true,
      comments:    { where: { isInternal: false }, orderBy: { createdAt: "asc" }, select: COMMENT_SELECT },
    },
  });
  if (!ticket) return null;
  const { description, senderName, comments, ...summary } = ticket;
  return {
    ...toPartnerSummary(summary),
    description,
    comments: comments.map((c) => toPartnerComment(c, senderName)),
  };
}

/**
 * Add a customer reply. Mirrors how Right Tracker stores replies from customers who have no
 * account (inbound email replies): senderType CUSTOMER, authorId = the ticket's owner, content
 * stored verbatim. Comment has no author-name column, and the staff thread already shows
 * CUSTOMER comments under the ticket's sender name, so no name prefix is written into content.
 * Status is left alone: the portal's reply endpoint does not move WAITING_FOR_CLIENT either.
 */
export async function addPartnerComment(
  ticketId: string, tenantId: string, input: PartnerCommentInput,
): Promise<PartnerTicketComment | null> {
  const ticket = await prisma.ticket.findFirst({
    where:  tenantTicket(ticketId, tenantId),
    select: { id: true, createdById: true, senderName: true },
  });
  if (!ticket) return null;

  const [comment] = await prisma.$transaction([
    prisma.comment.create({
      data: {
        content:    input.body,
        senderType: COMMENT_SENDER_TYPES[1],
        ticketId:   ticket.id,
        authorId:   ticket.createdById,
      },
      select: COMMENT_SELECT,
    }),
    prisma.ticket.update({ where: { id: ticket.id }, data: { updatedAt: new Date() } }),
  ]);
  return toPartnerComment(comment, ticket.senderName);
}
