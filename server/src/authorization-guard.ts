/**
 * 서명 직전 검사. 게이트웨이(prepare_payment)가 돌려준 서명 대상이
 * 예산 검증을 통과한 견적과 같은 내용인지 확인한다.
 * 이 검사가 없으면 승인한 금액·수취인과 다른 내용에 서명할 수 있다.
 */
import type { Quote } from './schemas.js';
import type { PreparedTypedData, TokenDomain } from './wallet.js';

export function findAuthorizationProblems(input: {
  typed: PreparedTypedData;
  quote: Quote;
  expectedDomain: TokenDomain;
  signerAddress: string;
  now: Date;
}): string[] {
  const { typed, quote, expectedDomain, signerAddress, now } = input;
  const { domain, message, primaryType } = typed;
  const problems: string[] = [];
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

  if (primaryType !== 'TransferWithAuthorization') problems.push('primaryType 불일치');
  if (domain.name !== expectedDomain.name) problems.push('domain.name 불일치');
  if (domain.version !== expectedDomain.version) problems.push('domain.version 불일치');
  if (domain.chainId !== expectedDomain.chainId || domain.chainId !== quote.chainId) {
    problems.push('domain.chainId 불일치');
  }
  if (
    !same(domain.verifyingContract, expectedDomain.verifyingContract) ||
    !same(domain.verifyingContract, quote.asset)
  ) {
    problems.push('domain.verifyingContract 불일치');
  }
  if (!same(message.from, signerAddress)) problems.push('from 이 서명 지갑과 다름');
  if (!same(message.to, quote.payTo)) problems.push('to 가 견적 수취인과 다름');
  if (!/^0x[0-9a-fA-F]{64}$/.test(message.nonce)) problems.push('nonce 가 bytes32 가 아님');

  const isUint = (value: string) => /^(0|[1-9]\d*)$/.test(value);
  if (!isUint(message.value) || message.value !== quote.amount.minorUnits) {
    problems.push('value 가 견적 금액과 다름');
  }
  if (!isUint(message.validAfter) || !isUint(message.validBefore)) {
    problems.push('유효 시간 형식 오류');
  } else {
    const nowSeconds = BigInt(Math.floor(now.getTime() / 1000));
    const quoteExpiry = BigInt(Math.floor(Date.parse(quote.expiresAt) / 1000));
    if (BigInt(message.validAfter) > nowSeconds) problems.push('validAfter 가 미래');
    if (BigInt(message.validBefore) <= nowSeconds) problems.push('validBefore 가 이미 지남');
    if (BigInt(message.validBefore) > quoteExpiry) {
      problems.push('validBefore 가 견적 만료 이후');
    }
  }
  return problems;
}
