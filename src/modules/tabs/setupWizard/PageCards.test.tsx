/* @vitest-environment jsdom */

import React, { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Card } from "../../../types/index.js";

vi.mock("../../components/CardArtImage.js", () => ({
  default: ({ art, style }: { art: { aspect: number }; style?: React.CSSProperties }) => (
    <span data-physical-card-art="true" data-art-aspect={String(art.aspect)} style={style} />
  ),
}));

import { PageCards } from "./PageCards.js";

const noop = () => undefined;

function CardsHarness({
  initialCards = [],
  onChange = vi.fn(),
  onPlaidLink = vi.fn(async () => undefined),
  onRemoveCard,
}: {
  initialCards?: Card[];
  onChange?: (cards: Card[]) => void;
  onPlaidLink?: () => Promise<void>;
  onRemoveCard?: (card: Card) => Promise<void> | void;
}) {
  const [cards, setCards] = useState(initialCards);
  return (
    <PageCards
      cards={cards}
      currencyCode="USD"
      onCardsChange={(nextCards) => {
        setCards(nextCards);
        onChange(nextCards);
      }}
      onPlaidLink={onPlaidLink}
      onRemoveCard={onRemoveCard}
      onNext={noop}
      onBack={noop}
      onSkip={noop}
    />
  );
}

afterEach(cleanup);

describe("PageCards progressive card setup", () => {
  it("shows the two entry actions before revealing manual selectors", () => {
    render(<CardsHarness />);

    const plaidButton = screen.getByRole("button", { name: /Link With Plaid/i }) as HTMLButtonElement;
    expect(plaidButton.disabled).toBe(true);
    expect(plaidButton.textContent).toContain("Available in the native iPhone app");
    expect(screen.getByRole("button", { name: /Add Manually/i })).not.toBeNull();
    expect(screen.queryByLabelText("Select Issuer")).toBeNull();
    expect(screen.queryByLabelText("Select Card")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Add Manually/i }));

    expect(screen.getByRole("dialog", { name: "Add a card manually" })).not.toBeNull();
    expect(screen.getByLabelText("Select Issuer")).not.toBeNull();
    expect(screen.getByLabelText("Select Card")).not.toBeNull();
  });

  it("adds a selected catalog card with truthful unknown amounts", () => {
    const onChange = vi.fn();
    render(<CardsHarness onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: /Add Manually/i }));

    fireEvent.click(screen.getByLabelText("Select Issuer"));
    fireEvent.click(screen.getByRole("option", { name: "Chase" }));
    fireEvent.click(screen.getByLabelText("Select Card"));
    fireEvent.click(screen.getByRole("option", { name: "Sapphire Preferred" }));
    fireEvent.click(screen.getByRole("button", { name: "Add Card" }));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0]?.[0]).toEqual(expect.objectContaining({
      institution: "Chase",
      issuer: "Chase",
      name: "Chase Sapphire Preferred",
      balance: null,
      limit: null,
      annualFee: null,
      annualFeeSource: "legacy_unknown",
      annualFeeCurrencyCode: null,
      annualFeeRecordBinding: null,
    }));
    expect(onChange.mock.calls[0]?.[0]?.[0]).not.toHaveProperty("nickname");
    expect(screen.queryByRole("dialog", { name: "Add a card manually" })).toBeNull();
    expect(screen.getByRole("button", { name: /Add Another Card/i })).not.toBeNull();
  });

  it("keeps the canonical catalog name behind the shorter Amex label", () => {
    const onChange = vi.fn();
    render(<CardsHarness onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: /Add Manually/i }));

    fireEvent.click(screen.getByLabelText("Select Issuer"));
    fireEvent.click(screen.getByRole("option", { name: "American Express" }));
    fireEvent.click(screen.getByLabelText("Select Card"));
    const goldOption = screen.getByRole("option", { name: "Gold" });
    expect(screen.queryByRole("option", { name: "American Express Gold Credit Card" })).toBeNull();
    fireEvent.click(goldOption);
    fireEvent.click(screen.getByRole("button", { name: "Add Card" }));

    expect(onChange.mock.calls[0]?.[0]?.[0]).toEqual(expect.objectContaining({
      institution: "American Express",
      issuer: "American Express",
      name: "American Express Gold Credit Card",
    }));

    const row = screen.getByRole("button", { name: /Edit American Express Gold balance and limit/i });
    expect(within(row).getByText("Gold")).not.toBeNull();
    expect(within(row).queryByText("American Express Gold Credit Card")).toBeNull();
  });
});

describe("PageCards tracked-card presentation", () => {
  it("shows genuine art and full ordered metadata without ellipsis styling", () => {
    const card: Card = {
      id: "chase-preferred",
      institution: "Chase",
      issuer: "Chase",
      name: "Chase Sapphire Preferred",
      balance: 1234.56,
      limit: 5000,
    };
    render(<CardsHarness initialCards={[card]} />);

    const row = screen.getByRole("button", { name: /Edit Chase Sapphire Preferred balance and limit/i });
    const institution = within(row).getByText("Chase");
    const name = within(row).getByText("Sapphire Preferred");
    const amounts = row.querySelector<HTMLElement>('[data-card-balance-limit="true"]');

    expect(row.querySelector('[data-onboarding-card-art="physical"]')).not.toBeNull();
    expect(row.querySelector('[data-physical-card-art="true"]')).not.toBeNull();
    expect(institution.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(name.compareDocumentPosition(amounts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(amounts?.textContent).toContain("Balance: $1,234.56 | Limit: $5,000");
    for (const element of [institution, name, amounts]) {
      expect(element?.style.textOverflow).not.toBe("ellipsis");
      expect(element?.style.whiteSpace).not.toBe("nowrap");
    }
  });

  it("uses linked values ahead of stale manual values and makes them read-only", () => {
    const onChange = vi.fn();
    const card: Card = {
      id: "linked-card",
      institution: "American Express",
      issuer: "American Express",
      name: "American Express Platinum Card",
      balance: 25,
      limit: 100,
      _plaidBalance: 345.67,
      _plaidLimit: 5000,
      _plaidAccountId: "plaid-card",
    };
    render(<CardsHarness initialCards={[card]} onChange={onChange} />);

    expect(screen.getByText("Balance: $345.67 | Limit: $5,000")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Edit American Express Platinum balance and limit/i }));

    expect((screen.getByLabelText("Current balance") as HTMLInputElement).readOnly).toBe(true);
    expect((screen.getByLabelText("Credit limit") as HTMLInputElement).readOnly).toBe(true);
    expect(screen.queryByLabelText(/nickname/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save Details" }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("renders unknown optional values honestly", () => {
    render(
      <CardsHarness
        initialCards={[{
          id: "unknown-values",
          institution: "Chase",
          issuer: "Chase",
          name: "Chase Freedom Unlimited",
          balance: null,
          limit: null,
        }]}
      />
    );

    expect(screen.getByText("Balance: Not Added | Limit: Not Added")).not.toBeNull();
  });
});

describe("PageCards balance and limit editor", () => {
  it("stages optional balance and limit, excludes nickname, and saves valid values", () => {
    const onChange = vi.fn();
    const card: Card = {
      id: "manual-card",
      institution: "Chase",
      issuer: "Chase",
      name: "Chase Freedom Unlimited",
      balance: null,
      limit: null,
    };
    render(<CardsHarness initialCards={[card]} onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: /Edit Chase Freedom Unlimited balance and limit/i }));
    const dialog = screen.getByRole("dialog", { name: /Edit Chase Freedom Unlimited balance and limit/i });
    expect(within(dialog).queryByLabelText(/nickname/i)).toBeNull();
    expect(dialog.querySelector('[data-manual-entry-surface="true"]')).toBeNull();

    fireEvent.change(within(dialog).getByLabelText("Current balance"), { target: { value: "1250.75" } });
    fireEvent.change(within(dialog).getByLabelText("Credit limit"), { target: { value: "5000" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save Details" }));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0]?.[0]).toEqual(expect.objectContaining({
      balance: 1250.75,
      balanceObservedAt: expect.any(String),
      limit: 5000,
      creditLimit: 5000,
    }));
  });

  it("rejects negative or non-finite values and keeps blank values null", () => {
    const onChange = vi.fn();
    render(
      <CardsHarness
        initialCards={[{
          id: "validated-card",
          institution: "Chase",
          issuer: "Chase",
          name: "Chase Freedom Unlimited",
          balance: null,
          limit: null,
        }]}
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Edit Chase Freedom Unlimited balance and limit/i }));
    fireEvent.change(screen.getByLabelText("Current balance"), { target: { value: "-5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Details" }));
    expect(screen.getByRole("alert").textContent).toContain("zero or more");
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Current balance"), { target: { value: "0" } });
    fireEvent.change(screen.getByLabelText("Credit limit"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Details" }));
    expect(onChange.mock.calls[0]?.[0]?.[0]).toEqual(expect.objectContaining({
      balance: 0,
      balanceObservedAt: expect.any(String),
      limit: null,
      creditLimit: null,
    }));
  });

  it("discards staged edits on cancel", () => {
    const onChange = vi.fn();
    render(
      <CardsHarness
        initialCards={[{
          id: "cancel-card",
          institution: "Chase",
          issuer: "Chase",
          name: "Chase Freedom Unlimited",
          balance: 10,
          limit: 100,
        }]}
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Edit Chase Freedom Unlimited balance and limit/i }));
    fireEvent.change(screen.getByLabelText("Current balance"), { target: { value: "99" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText("Balance: $10 | Limit: $100")).not.toBeNull();
  });

  it("routes removal through the owner callback when one is provided", async () => {
    const onChange = vi.fn();
    const onRemoveCard = vi.fn(async () => undefined);
    const card: Card = {
      id: "linked-remove-card",
      institution: "Chase",
      issuer: "Chase",
      name: "Chase Freedom Unlimited",
      balance: 10,
      limit: 100,
      _plaidAccountId: "linked-account",
    };
    render(
      <CardsHarness
        initialCards={[card]}
        onChange={onChange}
        onRemoveCard={onRemoveCard}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Edit Chase Freedom Unlimited balance and limit/i }));
    fireEvent.click(screen.getByRole("button", { name: "Remove Card" }));

    await waitFor(() => expect(onRemoveCard).toHaveBeenCalledWith(card));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: /Edit Chase Freedom Unlimited balance and limit/i })).toBeNull();
  });
});
