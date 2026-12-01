/**
 * EIP-712 서명 → 서명자 복구 검증.
 * 키는 실행할 때 메모리에 생성하며 저장·출력·전송하지 않는다.
 * 실행: npm run verify:eip712
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { parseConfig }from '../server/src/config.js';
import {
  LocalSigner,
  recoverTransferSigner,
  type PreparedTypedData,
} from '../server/src/wallet.js';

const config = parseConfig({ DB_PATH: ':memory:' });
const signer = LocalSigner.ephemeral();
const now = Math.floor(Date.now() / 1000);

const typed: PreparedTypedData = {
  domain: config.tokenDomain,
  primaryType: 'TransferWithAuthorization',
  message: {
    from: signer.address,
    to: config.payeeAddress,
    value: '50000',
    validAfter: String(now - 60),
    validBefore: String(now + 600),
    nonce: `0x${randomBytes(32).toString('hex')}`,
  },
};

const { signature, digest } = await signer.signTransferAuthorization(typed);
const recovered = recoverTransferSigner(typed, signature);

console.log('도메인        :', JSON.stringify(typed.domain));
console.log('서명 지갑     :', signer.address);
console.log('복구한 서명자 :', recovered);
console.log('다이제스트    :', digest);
assert.equal(recovered, signer.address);
console.log('PASS  서명자 일치');

const tampered: [string, PreparedTypedData][] = [
  ['value 변조', { ...typed, message: { ...typed.message, value: '150000' } }],
  ['to 변조', { ...typed, message: { ...typed.message, to: signer.address } }],
  ['chainId 변조', { ...typed, domain: { ...typed.domain, chainId: 177 } }],
];
for (const [label, altered] of tampered) {
  assert.notEqual(recoverTransferSigner(altered, signature), signer.address);
  console.log(`PASS  ${label} 시 서명자 불일치`);
}
console.log('EIP-712 검증 통과');
