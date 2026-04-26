export function buildBudgetCoach(status, lines = []) {
  const readyToAssign = Number(status?.readyToAssign) || 0;
  const totalAssigned = Number(status?.totalAssigned) || 0;
  const totalBills = Number(status?.totalBills) || 0;
  const totalNeeds = Number(status?.totalNeeds) || 0;
  const totalWants = Number(status?.totalWants) || 0;
  const totalSavings = Number(status?.totalSavings) || 0;
  const income = totalAssigned + readyToAssign;
  const wantsShare = income > 0 ? totalWants / income : 0;
  const savingsShare = income > 0 ? totalSavings / income : 0;
  const fixedShare = income > 0 ? (totalBills + totalNeeds) / income : 0;
  const sortedLines = [...(Array.isArray(lines) ? lines : [])].sort((a, b) => (Number(b?.amount) || 0) - (Number(a?.amount) || 0));
  const largestWant = sortedLines.find((line) => line?.bucket === "wants" && (Number(line?.amount) || 0) > 0);
  const largestSavings = sortedLines.find((line) => line?.bucket === "savings" && (Number(line?.amount) || 0) > 0);

  if (income <= 0) {
    return {
      tone: "neutral",
      title: "Add take-home pay",
      detail: "Catalyst needs a paycheck amount before it can judge whether every dollar has a job.",
      amount: 0,
      action: "set-income",
    };
  }

  if (readyToAssign > 0.5) {
    const targetBucket = totalBills <= 0 ? "bills" : totalNeeds <= 0 ? "needs" : savingsShare < 0.1 ? "savings" : "wants";
    return {
      tone: targetBucket === "wants" ? "blue" : "green",
      title: `Assign ${formatBudgetCoachMoney(readyToAssign)} next`,
      detail:
        targetBucket === "bills"
          ? "Start with fixed bills before lifestyle spending."
          : targetBucket === "needs"
            ? "Fund essentials next so the plan is not falsely flexible."
            : targetBucket === "savings"
              ? "Route the open cash to savings or debt payoff before increasing wants."
              : "The plan is funded; remaining cash can be assigned intentionally.",
      amount: readyToAssign,
      action: "assign-surplus",
      bucket: targetBucket,
    };
  }

  if (readyToAssign < -0.5) {
    const trimLine = largestWant || largestSavings || sortedLines[0] || null;
    return {
      tone: "red",
      title: `Trim ${formatBudgetCoachMoney(Math.abs(readyToAssign))}`,
      detail: trimLine
        ? `Start with ${trimLine.name}; it is the largest flexible line in this paycheck plan.`
        : "Reduce planned lines until the paycheck is no longer over-assigned.",
      amount: Math.abs(readyToAssign),
      action: "trim-overage",
      lineId: trimLine?.id || null,
    };
  }

  if (fixedShare > 0.8) {
    return {
      tone: "amber",
      title: "Fixed costs are crowding the plan",
      detail: `${Math.round(fixedShare * 100)}% of take-home is bills and needs. Keep wants lean until income or fixed costs improve.`,
      amount: 0,
      action: "fixed-cost-warning",
    };
  }

  if (wantsShare > 0.3 && savingsShare < 0.1) {
    return {
      tone: "amber",
      title: "Rebalance wants into goals",
      detail: `Wants are ${Math.round(wantsShare * 100)}% of take-home while savings is ${Math.round(savingsShare * 100)}%. Move a small slice to savings or debt payoff.`,
      amount: 0,
      action: "rebalance-wants",
      lineId: largestWant?.id || null,
    };
  }

  return {
    tone: "green",
    title: "Every dollar has a job",
    detail: "The paycheck is balanced. Keep the next audit focused on actual spend versus these assignments.",
    amount: 0,
    action: "balanced",
  };
}

function formatBudgetCoachMoney(value) {
  return `$${Math.round(Math.abs(Number(value) || 0)).toLocaleString("en-US")}`;
}
