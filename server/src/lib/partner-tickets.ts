// Pure rules for the Lead To Deal partner ticket API: request schemas, status labels and response shapes.
import { COMMENT_SENDER_TYPES, STATUS, TICKET_TYPE, z, type StatusValue } from "@tms/core";

/** Every ticket raised through the partner API lives in this project. */
export const LEAD_TO_DEAL_PROJECT = "Lead To Deal";

/** Shown instead of the agent's real name, exactly as the customer portal does. */
export const SUPPORT_TEAM_AUTHOR = "Support Team";

// ──────────────────────────────────────
// Status words shown to the partner's customer
// ──────────────────────────────────────

export const PARTNER_STATUS_LABELS = ["Open", "In progress", "Waiting for you", "Resolved", "Closed"] as const;
export type PartnerStatusLabel = (typeof PARTNER_STATUS_LABELS)[number];

const STATUS_LABEL: Record<StatusValue, PartnerStatusLabel> = {
  [STATUS.UN_ASSIGNED]:        "Open",
  [STATUS.OPEN_NOT_STARTED]:   "Open",
  [STATUS.SUBMITTED]:          "Open",
  [STATUS.ADMIN_REVIEW]:       "Open",
  [STATUS.REOPENED]:           "Open",
  [STATUS.OPEN_IN_PROGRESS]:   "In progress",
  [STATUS.OPEN_QA]:            "In progress",
  [STATUS.PLANNING]:           "In progress",
  [STATUS.CUSTOMER_APPROVAL]:  "In progress",
  [STATUS.APPROVED]:           "In progress",
  [STATUS.WAITING_FOR_CLIENT]: "Waiting for you",
  [STATUS.OPEN_DONE]:          "Resolved",
  [STATUS.CLOSED]:             "Closed",
};

export function partnerStatusLabel(status: StatusValue): PartnerStatusLabel {
  return STATUS_LABEL[status];
}

// ──────────────────────────────────────
// Request schemas
// ──────────────────────────────────────

const requiredText = (max: number) =>
  z.string({ error: "Required" }).trim().min(1, "Required").max(max, `Must be ${max} characters or fewer`);

const emailField = z.string({ error: "Required" }).trim().max(254, "Must be 254 characters or fewer")
  .email("Must be a valid email address");

const tenantIdField = requiredText(100);

export const partnerTenantQuerySchema = z.object({ tenantId: tenantIdField });

export const partnerListQuerySchema = z.object({
  tenantId: tenantIdField,
  page:     z.coerce.number().int().min(1, "Must be 1 or more").default(1),
  pageSize: z.coerce.number().int().min(1, "Must be 1 or more").max(50, "Must be 50 or fewer").default(20),
});

export const partnerCreateTicketSchema = z.object({
  tenantId:    tenantIdField,
  tenantName:  requiredText(200),
  name:        requiredText(120),
  email:       emailField,
  subject:     requiredText(200),
  description: requiredText(5000),
  type:        z.enum([TICKET_TYPE.BUG, TICKET_TYPE.SUPPORT, TICKET_TYPE.REQUIREMENT]).default(TICKET_TYPE.SUPPORT),
});
export type PartnerCreateTicketInput = z.infer<typeof partnerCreateTicketSchema>;

export const partnerCommentSchema = z.object({
  name:  requiredText(120),
  email: emailField,
  body:  requiredText(5000),
});
export type PartnerCommentInput = z.infer<typeof partnerCommentSchema>;

/** Flatten zod issues into `{ field: firstMessage }` for the contract's 400 body. */
export function validationFields(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? String(issue.path[0]) : "body";
    fields[key] ??= issue.message;
  }
  return fields;
}

// ──────────────────────────────────────
// Response shapes
// ──────────────────────────────────────

export interface PartnerTicketSummary {
  ticketId: string; title: string; type: string; priority: string;
  status: string; statusLabel: PartnerStatusLabel; createdAt: string; updatedAt: string;
}
export interface PartnerTicketComment { id: string; author: string; fromCustomer: boolean; body: string; createdAt: string }
export interface PartnerTicketDetail extends PartnerTicketSummary { description: string; comments: PartnerTicketComment[] }

export interface SummaryRow {
  ticketId: string; title: string; type: string; priority: string;
  status: StatusValue; createdAt: Date; updatedAt: Date;
}
export interface CommentRow { id: string; content: string; senderType: string; createdAt: Date }

export function toPartnerSummary(row: SummaryRow): PartnerTicketSummary {
  return {
    ticketId:    row.ticketId,
    title:       row.title,
    type:        row.type,
    priority:    row.priority,
    status:      row.status,
    statusLabel: partnerStatusLabel(row.status),
    createdAt:   row.createdAt.toISOString(),
    updatedAt:   row.updatedAt.toISOString(),
  };
}

/**
 * Agent replies are always "Support Team". Customer replies are credited to the
 * ticket's sender, the same name the staff reply thread shows for CUSTOMER comments.
 */
export function toPartnerComment(row: CommentRow, ticketSenderName: string | null): PartnerTicketComment {
  const fromCustomer = row.senderType === COMMENT_SENDER_TYPES[1];
  return {
    id:           row.id,
    author:       fromCustomer ? (ticketSenderName ?? "Customer") : SUPPORT_TEAM_AUTHOR,
    fromCustomer,
    body:         row.content,
    createdAt:    row.createdAt.toISOString(),
  };
}
