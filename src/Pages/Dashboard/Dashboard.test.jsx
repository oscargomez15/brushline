import React from "react";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import Dashboard from "./Dashboard";

jest.mock("netlify-identity-widget", () => ({ currentUser: () => ({ jwt: async () => "token" }) }));
jest.mock("./UpcomingAppointments", () => () => null);

beforeEach(() => localStorage.clear());
afterEach(() => jest.restoreAllMocks());

test.each([
  [3, 2500, "$2,500", "Based on 3 approved quotes in 2026"],
  [1, 750, "$750", "Based on 1 approved quote in 2026"],
  [0, 0, "—", "No approved jobs in 2026 yet"],
])("average job size widget displays the approved-job metric for %i jobs", async (count, average, display, note) => {
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ year: 2026, approvedQuotesYTD: count, avgApprovedQuote: average, approvedRevenueYTD: count * average }),
  });
  render(<MemoryRouter><Dashboard /></MemoryRouter>);
  const card = await screen.findByRole("region", { name: "Average Job Size (YTD)" });
  expect(within(card).getByText(display)).toBeTruthy();
  expect(within(card).getByText(note)).toBeTruthy();
  expect(screen.queryByText("Average Approved Quote")).toBeNull();
});
