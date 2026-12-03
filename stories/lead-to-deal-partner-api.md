# Story: Lead To Deal raises and tracks support tickets through a partner API

> **Status:** Built on `feat/lead-to-deal-tickets` (2 Dec 2026). The Lead To Deal side (its Feature 29) is merged there.

## Epic
Lead To Deal's server raises, lists and replies to tickets in Right Tracker on behalf of a company's Org Admin, so the customer never needs a Right Tracker account.

## Decisions
| # | Decision |
|---|---|
| 1 | Server to server only, with one secret key in `x-api-key` (`LEAD_TO_DEAL_API_KEY` here, `RIGHT_TRACKER_API_KEY` in Lead To Deal). Unset key = every request 401. |
| 2 | Every ticket from this API has project `Lead To Deal` and the Lead To Deal company as `tenantId` / `tenantName` (two new nullable columns on Ticket). |
| 3 | Every read is filtered by project and `tenantId`; another company's ticket answers **404**, never 403. |
| 4 | The customer sees five status words: Open, In progress, Waiting for you, Resolved, Closed. |
| 5 | Agent replies are shown as "Support Team"; internal notes are never returned. |

## Story 1 — Lead To Deal raises a ticket
- [x] `POST /api/partner/lead-to-deal/tickets` with `tenantId, tenantName, name, email, subject, description, type?` (SUPPORT default, BUG, REQUIREMENT)
- [x] 400 `{ error: "Validation failed", fields }` on bad input; 201 with the ticket summary
- [x] Created UN_ASSIGNED, MEDIUM, owned by the first admin; the admin is emailed with project and tenant

## Story 2 — Lead To Deal lists and opens its tickets
- [x] `GET /tickets?tenantId=&page=&pageSize=` (max 50), newest first, that tenant only
- [x] `GET /tickets/:ticketId?tenantId=` with the customer-visible thread

## Story 3 — Lead To Deal replies
- [x] `POST /tickets/:ticketId/comments?tenantId=` with `name, email, body`, stored as a CUSTOMER comment (as inbound email replies are)

## Files
`server/src/routes/partner.ts`, `server/src/middleware/partnerApiKey.ts`, `server/src/lib/partner-tickets.ts`, `server/src/lib/partner-ticket-service.ts`, migration `20261202000000_ticket_partner_tenant`, tests `server/src/lib/partner-tickets.test.ts` and `tests/partner-lead-to-deal.spec.ts`.

## Not done
- Staff ticket screens do not yet show or filter by tenant.
- Status changes are not pushed to Lead To Deal; it asks fresh on every load.
