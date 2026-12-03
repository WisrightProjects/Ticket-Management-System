// Unit tests for the Lead To Deal partner API's pure rules: status labels, schemas, comment authorship.
import { describe, expect, test } from "bun:test";
import { STATUSES } from "@tms/core";
import {
  PARTNER_STATUS_LABELS, partnerCreateTicketSchema, partnerListQuerySchema, partnerStatusLabel,
  toPartnerComment, validationFields,
} from "./partner-tickets";

describe("partnerStatusLabel", () => {
  test.each([
    ["UN_ASSIGNED", "Open"], ["OPEN_NOT_STARTED", "Open"], ["SUBMITTED", "Open"], ["ADMIN_REVIEW", "Open"], ["REOPENED", "Open"],
    ["OPEN_IN_PROGRESS", "In progress"], ["OPEN_QA", "In progress"], ["PLANNING", "In progress"],
    ["CUSTOMER_APPROVAL", "In progress"], ["APPROVED", "In progress"],
    ["WAITING_FOR_CLIENT", "Waiting for you"], ["OPEN_DONE", "Resolved"], ["CLOSED", "Closed"],
  ] as const)("%s -> %s", (status, label) => {
    expect(partnerStatusLabel(status)).toBe(label);
  });

  test("every internal status maps to one of the five words", () => {
    for (const status of STATUSES) expect(PARTNER_STATUS_LABELS).toContain(partnerStatusLabel(status));
  });
});

describe("partnerCreateTicketSchema", () => {
  const valid = { tenantId: "t-1", tenantName: "Acme", name: "Asha", email: "asha@example.com", subject: "Help", description: "Details" };

  test("defaults type to SUPPORT and trims text", () => {
    const parsed = partnerCreateTicketSchema.parse({ ...valid, subject: "  Help  " });
    expect(parsed.type).toBe("SUPPORT");
    expect(parsed.subject).toBe("Help");
  });

  test("reports each bad field once", () => {
    const result = partnerCreateTicketSchema.safeParse({ ...valid, email: "nope", subject: "   ", type: "TASK", tenantId: undefined });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(Object.keys(validationFields(result.error)).sort()).toEqual(["email", "subject", "tenantId", "type"]);
  });

  test("enforces length limits", () => {
    expect(partnerCreateTicketSchema.safeParse({ ...valid, tenantId: "x".repeat(101) }).success).toBe(false);
    expect(partnerCreateTicketSchema.safeParse({ ...valid, description: "x".repeat(5001) }).success).toBe(false);
  });
});

describe("partnerListQuerySchema", () => {
  test("defaults paging and caps pageSize at 50", () => {
    expect(partnerListQuerySchema.parse({ tenantId: "t" })).toEqual({ tenantId: "t", page: 1, pageSize: 20 });
    expect(partnerListQuerySchema.safeParse({ tenantId: "t", pageSize: "51" }).success).toBe(false);
  });
});

describe("toPartnerComment", () => {
  const row = { id: "c1", content: "Hi", createdAt: new Date("2026-12-01T00:00:00Z") };

  test("agent replies are always credited to the Support Team", () => {
    expect(toPartnerComment({ ...row, senderType: "AGENT" }, "Asha").author).toBe("Support Team");
  });

  test("customer replies carry the ticket sender's name", () => {
    expect(toPartnerComment({ ...row, senderType: "CUSTOMER" }, "Asha")).toEqual({
      id: "c1", author: "Asha", fromCustomer: true, body: "Hi", createdAt: "2026-12-01T00:00:00.000Z",
    });
  });
});
