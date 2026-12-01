/**
 * EIP-712 서명 모듈 — EIP-3009 TransferWithAuthorization.
 *
 * 주의: 여기서 쓰는 도메인(name, version, verifyingContract)은 데모용 가정값이다.
 * 실제 HSP 도메인과 서명 타입은 자격증명·도구 스키마 확보 후 확인해 교체해야 한다.
 */
import { TypedDataEncoder, verifyTypedData, Wallet, type TypedDataField } from 'ethers';

export interface TokenDomain {
  name: string;
  version: string;
  chainId: number;
  verifyingContract: string;
}

export interface TransferAuthorization {
  from: string;
  to: string;
  /** uint256, 토큰 최소 단위 */
  value: string;
  /** uint256, unix seconds */
  validAfter: string;
  /** uint256, unix seconds */
  validBefore: string;
  /** bytes32 */
  nonce: string;
}

export interface PreparedTypedData {
  domain: TokenDomain;
  primaryType: 'TransferWithAuthorization';
  message: TransferAuthorization;
}

export const TRANSFER_WITH_AUTHORIZATION_TYPES: Record<string, TypedDataField[]> = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
};

export interface SignedAuthorization {
  signature: string;
  digest: string;
  signer: string;
}

export function hashTransferAuthorization(typed: PreparedTypedData): string {
  return TypedDataEncoder.hash(typed.domain, TRANSFER_WITH_AUTHORIZATION_TYPES, {
    ...typed.message,
  });
}

export function recoverTransferSigner(typed: PreparedTypedData, signature: string): string {
  return verifyTypedData(
    typed.domain,
    TRANSFER_WITH_AUTHORIZATION_TYPES,
    { ...typed.message },
    signature,
  );
}

/** 개인키는 private 필드에만 두고 어떤 경로로도 반환·출력하지 않는다. */
export class LocalSigner {
  readonly #wallet: Wallet;
  readonly source: 'ephemeral' | 'env';
  #signCount = 0;

  private constructor(wallet: Wallet, source: 'ephemeral' | 'env') {
    this.#wallet = wallet;
    this.source = source;
  }

  /** 프로세스 메모리에만 존재하는 임시 테스트 키 */
  static ephemeral(): LocalSigner {
    return new LocalSigner(new Wallet(Wallet.createRandom().privateKey), 'ephemeral');
  }

  static fromPrivateKey(privateKey: string): LocalSigner {
    try {
      return new LocalSigner(new Wallet(privateKey), 'env');
    } catch {
      // 원본 오류는 키 값이 섞일 수 있으므로 전달하지 않는다.
      throw new Error('WALLET_PRIVATE_KEY 형식이 올바르지 않습니다.');
    }
  }

  get address(): string {
    return this.#wallet.address;
  }

  /** 이 인스턴스가 만든 서명 수 */
  get signCount(): number {
    return this.#signCount;
  }

  async signTransferAuthorization(typed: PreparedTypedData): Promise<SignedAuthorization> {
    // 게이트웨이가 준 타입 정의는 쓰지 않고 항상 로컬 상수로 서명한다.
    const signature = await this.#wallet.signTypedData(
      typed.domain,
      TRANSFER_WITH_AUTHORIZATION_TYPES,
      { ...typed.message },
    );
    this.#signCount += 1;
    return { signature, digest: hashTransferAuthorization(typed), signer: this.address };
  }
}
