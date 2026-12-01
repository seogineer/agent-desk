/**
 * 금액 변환. 화면 표시액(10진 문자열, 예: "0.05")과
 * 토큰 최소 단위(정수, 예: 50000n)를 구분해 다룬다. 부동소수점은 쓰지 않는다.
 */

/** 데모 가정: USDC 6 decimals */
export const USDC_DECIMALS = 6;

const DECIMAL_PATTERN = /^(0|[1-9]\d*)(\.\d+)?$/;

export function toMinorUnits(display: string, decimals: number = USDC_DECIMALS): bigint {
  const match = DECIMAL_PATTERN.exec(display);
  if (!match) throw new RangeError(`잘못된 금액 표기: ${display}`);
  const whole = match[1] ?? '0';
  const fraction = (match[2] ?? '').slice(1);
  if (fraction.length > decimals) {
    throw new RangeError(`소수 자릿수가 ${decimals}자리를 초과: ${display}`);
  }
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, '0') || '0');
}

/** 최소 단위를 표시액으로 바꾼다. 소수점 아래 최소 2자리를 유지한다. */
export function toDisplayAmount(minorUnits: bigint, decimals: number = USDC_DECIMALS): string {
  const negative = minorUnits < 0n;
  const absolute = negative ? -minorUnits : minorUnits;
  const base = 10n ** BigInt(decimals);
  const whole = (absolute / base).toString();
  let fraction = decimals === 0 ? '' : (absolute % base).toString().padStart(decimals, '0');
  fraction = fraction.replace(/0+$/, '');
  if (decimals >= 2) fraction = fraction.padEnd(2, '0');
  const body = fraction ? `${whole}.${fraction}` : whole;
  return negative ? `-${body}` : body;
}
