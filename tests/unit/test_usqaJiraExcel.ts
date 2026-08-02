import { describe, expect, it } from "vitest";
import {
  parseAcIdAndText,
  parseJiraDescriptionForUsqa,
  splitAcceptanceCriteria,
} from "../../src/core/usqaJiraExcel";

const TPNP_47118_DESCRIPTION = `As a Platform Administrator
I want to be warned before my session expires and be redirected to login upon expiry
So that I can maintain security and prevent unauthorized access

Acceptance Criteria

AC-01: Session timeout warning
Given I am logged in and inactive
When my session is about to expire
Then I should receive a warning notification

AC-02: Automatic logout after session expiry
Given I am logged in and inactive
When my session expires
Then I should be automatically logged out and redirected to the login page

AC-03: Session continuation upon activity
Given I am logged in and receive a timeout warning
When I perform an action before the session expires
Then my session should continue without logging me out

AC-04: Session expiry handling on different devices
Given I am logged in on multiple devices
When my session expires on one device
Then I should be logged out on that device only`;

describe("splitAcceptanceCriteria", () => {
  it("keeps AC header + Gherkin together for Jira-style descriptions", () => {
    const acBlock = TPNP_47118_DESCRIPTION.split(/Acceptance Criteria/i)[1] ?? "";
    const items = splitAcceptanceCriteria(acBlock);
    expect(items).toHaveLength(4);
    expect(items[0]).toMatch(/^AC-01:/i);
    expect(items[0]).toMatch(/Given I am logged in and inactive/i);
    expect(items[3]).toMatch(/^AC-04:/i);
  });

  it("still splits Gherkin-only blocks when no AC headers exist", () => {
    const block = `Given a user is logged in
When they click logout
Then they are signed out

Given a user is inactive
When the session expires
Then they are redirected`;
    const items = splitAcceptanceCriteria(block);
    expect(items).toHaveLength(2);
  });
});

describe("parseJiraDescriptionForUsqa", () => {
  it("extracts four ACs from TPNP-47118-style Jira description", () => {
    const parsed = parseJiraDescriptionForUsqa(
      TPNP_47118_DESCRIPTION,
      "Implement session timeout warning, expiry handling, and redirect to login.",
    );
    expect(parsed.acList).toHaveLength(4);
    const ids = parsed.acList.map((raw) => parseAcIdAndText(raw).acId);
    expect(ids).toEqual(["AC-01", "AC-02", "AC-03", "AC-04"]);
  });
});
