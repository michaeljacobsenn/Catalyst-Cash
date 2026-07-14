import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function readSource(path: string) {
  return readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
}

describe("final elevated surfaces use shared section frames", () => {
  it("Audit History uses shared flat section frames for archive and empty states", () => {
    const source = readSource("modules/tabs/HistoryTab.tsx");

    expect(source).toContain("sectionOpenStyle(SECTION_TONES.primary");
    expect(source).toContain("sectionOpenStyle(SECTION_TONES.neutral");
    expect(source).toContain("sectionIconTileStyle(archiveAccent");
    expect(source).not.toContain("vaultSectionFrameStyle");
    expect(source).not.toContain("boxShadow: T.shadow.lg");
  });

  it("Audit Setup removes Card shells and keeps flat shared frames", () => {
    const source = readSource("modules/tabs/InputForm.tsx");
    const configSectionSource = readSource("modules/tabs/inputForm/ConfigSection.tsx");

    expect(source).toContain("sectionOpenStyle(SECTION_TONES.primary");
    expect(source).toContain("sectionOpenStyle(SECTION_TONES.action");
    expect(source).toContain("sectionFormWellStyle()");
    expect(source).not.toContain("<Card");
    expect(source).not.toContain("linear-gradient(180deg");
    expect(source).not.toContain("boxShadow: T.shadow.card");
    expect(configSectionSource).toContain("sectionOpenStyle(SECTION_TONES.primary");
    expect(configSectionSource).toContain("sectionOpenStyle(SECTION_TONES.cash");
    expect(configSectionSource).not.toContain("<Card");
    expect(configSectionSource).not.toContain("linear-gradient(180deg");
    expect(configSectionSource).not.toContain("vaultSectionFrameStyle");
  });

  it("Vault snapshot and credit utilization containers are flat, with data-viz gradients preserved", () => {
    const portfolioSource = readSource("modules/tabs/CardPortfolioTab.tsx");
    const creditUtilizationSource = readSource("modules/portfolio/CreditUtilizationWidget.tsx");
    const vaultFrameSource = readSource("modules/portfolio/vaultHeaderStyles.ts");

    expect(portfolioSource).toContain("sectionOpenStyle(SECTION_TONES.primary");
    expect(portfolioSource).not.toContain("boxShadow: T.shadow.card");
    expect(creditUtilizationSource).toContain("sectionOpenStyle(SECTION_TONES.primary");
    expect(creditUtilizationSource).not.toContain("linear-gradient(180deg");
    expect(creditUtilizationSource).toContain("linear-gradient(90deg, ${utilColor}, ${T.accent.primary})");
    expect(vaultFrameSource).toContain("sectionOpenStyle(tone");
    expect(vaultFrameSource).toContain("return \"transparent\"");
    expect(vaultFrameSource).not.toContain("background: T.bg.card");
    expect(portfolioSource).toContain("box-shadow: none !important");
  });

  it("Vault group headers use their dedicated shared accents", () => {
    expect(readSource("modules/portfolio/BankAccountsSection.tsx")).toContain("SECTION_TONES.cash");
    expect(readSource("modules/portfolio/CreditCardsSection.tsx")).toContain("vaultCreditHeaderAccent");
    expect(readSource("modules/portfolio/OtherAssetsSection.tsx")).toContain("vaultDebtHeaderAccent");
    expect(readSource("modules/portfolio/InvestmentsSection.tsx")).toContain("SECTION_TONES.investments");
  });
});
