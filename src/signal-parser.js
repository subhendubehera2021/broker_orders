function findLineValue(text, labelPattern) {
  const line = text.split(/\r?\n/).find((candidate) => labelPattern.test(candidate));
  if (!line) {
    return null;
  }

  const label = line.match(labelPattern);
  return line.slice(label.index + label[0].length).trim();
}

function parseNumber(value) {
  if (value === null) {
    return null;
  }

  const number = Number(value.replaceAll(",", ""));
  return Number.isFinite(number) ? number : null;
}

function firstNumber(value) {
  const match = value?.match(/\d[\d,]*(?:\.\d+)?/);
  return match ? parseNumber(match[0]) : null;
}

export function parseSignalMessage(text, sentAt = null) {
  const indexMatch = text.match(/\b[A-Z0-9-]*NIFTY[A-Z0-9-]*\b/i);
  if (!indexMatch) {
    return null;
  }

  const headline = text.match(
    /\b(BUY|SELL)\s+([A-Z][A-Z0-9-]*)\s+(CE|PE)\s+([\d,]+(?:\.\d+)?)/i,
  );
  const side = headline?.[1]?.toUpperCase()
    ?? text.match(/\b(BUY|SELL)\b/i)?.[1]?.toUpperCase()
    ?? null;
  const entryValue = findLineValue(text, /\bEntry(?:\s+Range)?\s*:/i);
  const entryNumbers = entryValue?.match(/\d[\d,]*(?:\.\d+)?/g) ?? [];
  const entryHigh = entryNumbers.length > 0
    ? Math.max(...entryNumbers.map(parseNumber).filter(Number.isFinite))
    : null;
  const targetValue = findLineValue(text, /\bTarget\s*:/i);
  const stopLossValue = findLineValue(text, /\bStop\s*Loss\s*:/i);
  const validity = findLineValue(text, /\bValid\s+for\s*:/i);
  const strike = headline?.[4] ?? text.match(/\b(?:CE|PE)\s+([\d,]+(?:\.\d+)?)/i)?.[1] ?? null;

  return {
    side,
    index: headline?.[2]?.toUpperCase() ?? indexMatch[0].toUpperCase(),
    option: headline?.[3]?.toUpperCase() ?? text.match(/\b(CE|PE)\b/i)?.[1]?.toUpperCase() ?? null,
    strike: parseNumber(strike),
    entryHigh,
    target: firstNumber(targetValue),
    stopLoss: firstNumber(stopLossValue),
    validity,
    sentAt: typeof sentAt === "string" ? sentAt : null,
  };
}

export function parseVipSignalMessage(text, sentAt = null) {
  const headline = text.match(/\b(BUY|SELL)\s+NIFTY\s+([\d,]+(?:\.\d+)?)\s+(CE|PE)\b/i);
  if (!headline) {
    return null;
  }

  const entryValue = findLineValue(text, /\bEntry\s*:/i);
  const entryRange = entryValue?.match(
    /([\d,]+(?:\.\d+)?)\s*[-–—]\s*₹?\s*([\d,]+(?:\.\d+)?)/,
  );
  const entryLow = entryRange ? parseNumber(entryRange[1]) : null;
  const entryHigh = entryRange ? parseNumber(entryRange[2]) : null;

  return {
    side: headline[1].toUpperCase(),
    index: "NIFTY",
    option: headline[3].toUpperCase(),
    strike: parseNumber(headline[2]),
    entryLow,
    entryHigh,
    entryPrice: entryHigh,
    target: null,
    stopLoss: null,
    validity: text.match(/\bIntraday\s+Trade\b/i)?.[0] ?? null,
    sentAt: typeof sentAt === "string" ? sentAt : null,
  };
}
