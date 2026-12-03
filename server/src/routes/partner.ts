// Lead To Deal partner ticket API (/api/partner/lead-to-deal): API-key auth, no session; Lead To Deal's server raises and tracks its tenants' tickets.
import express, { Router, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import { requirePartnerApiKey } from "../middleware/partnerApiKey.js";
import {
  partnerCommentSchema, partnerCreateTicketSchema, partnerListQuerySchema, partnerTenantQuerySchema, validationFields,
} from "../lib/partner-tickets.js";
import { addPartnerComment, createPartnerTicket, getPartnerTicket, listPartnerTickets } from "../lib/partner-ticket-service.js";
import { pushSyncToWisework } from "./tickets.js";

const router = Router();
const TICKET_ID = /^TKT-\d{1,9}$/;

// Order matters: the key is checked before rate limiting and before the body is parsed.
router.use(requirePartnerApiKey("LEAD_TO_DEAL_API_KEY"));
// One partner server speaks for every tenant, so the budget is wider than the per-browser /api limit.
router.use(rateLimit({
  windowMs:        15 * 60 * 1000,
  max:             process.env.NODE_ENV === "production" ? 1000 : 5000,
  standardHeaders: true,
  legacyHeaders:   false,
  message:         { error: "Too many requests. Please try again later." },
}));
router.use(express.json({ limit: "50kb" }));

function validationFailed(res: Response, fields: Record<string, string>): void {
  res.status(400).json({ error: "Validation failed", fields });
}

function ticketNotFound(res: Response): void {
  res.status(404).json({ error: "Ticket not found" });
}

// POST /tickets — raise a ticket for a tenant
router.post("/tickets", async (req: Request, res: Response) => {
  const parsed = partnerCreateTicketSchema.safeParse(req.body ?? {});
  if (!parsed.success) { validationFailed(res, validationFields(parsed.error)); return; }
  res.status(201).json(await createPartnerTicket(parsed.data));
});

// GET /tickets?tenantId=X&page=1&pageSize=20 — the tenant's tickets, newest first
router.get("/tickets", async (req: Request, res: Response) => {
  const parsed = partnerListQuerySchema.safeParse(req.query);
  if (!parsed.success) { validationFailed(res, validationFields(parsed.error)); return; }
  const { tenantId, page, pageSize } = parsed.data;
  res.json(await listPartnerTickets(tenantId, page, pageSize));
});

// GET /tickets/:ticketId?tenantId=X — one ticket with its customer-visible thread
router.get("/tickets/:ticketId", async (req: Request<{ ticketId: string }>, res: Response) => {
  const query = partnerTenantQuerySchema.safeParse(req.query);
  if (!query.success) { validationFailed(res, validationFields(query.error)); return; }
  if (!TICKET_ID.test(req.params.ticketId)) { ticketNotFound(res); return; }
  const ticket = await getPartnerTicket(req.params.ticketId, query.data.tenantId);
  if (!ticket) { ticketNotFound(res); return; }
  res.json(ticket);
});

// POST /tickets/:ticketId/comments?tenantId=X — customer reply
router.post("/tickets/:ticketId/comments", async (req: Request<{ ticketId: string }>, res: Response) => {
  const query = partnerTenantQuerySchema.safeParse(req.query);
  if (!query.success) { validationFailed(res, validationFields(query.error)); return; }
  if (!TICKET_ID.test(req.params.ticketId)) { ticketNotFound(res); return; }
  const body = partnerCommentSchema.safeParse(req.body ?? {});
  if (!body.success) { validationFailed(res, validationFields(body.error)); return; }
  const comment = await addPartnerComment(req.params.ticketId, query.data.tenantId, body.data);
  if (!comment) { ticketNotFound(res); return; }
  res.status(201).json(comment);
  // Keeps an assigned developer's WiseWork copy in step, as for every customer comment.
  void pushSyncToWisework(req.params.ticketId, body.data.name);
});

// Unknown partner paths answer JSON instead of falling through to the session-authed app.
router.use((_req: Request, res: Response) => {
  res.status(404).json({ error: "Not found" });
});

export default router;
