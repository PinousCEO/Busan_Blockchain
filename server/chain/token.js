// The app and browser wallets sign legacy web3 transactions. Use the official Token program's
// instruction builders and account codecs, converting only the outer account metadata.
import { PublicKey, TransactionInstruction } from '@solana/web3.js';
import { createNoopSigner, isSignerRole, isWritableRole, unwrapOption } from '@solana/kit';
import {
  TOKEN_PROGRAM_ADDRESS, ASSOCIATED_TOKEN_PROGRAM_ADDRESS, getTokenSize, getMintSize,
  getTokenDecoder, getMintDecoder, getMintToInstruction, getTransferCheckedInstruction,
  getInitializeMint2Instruction, getCreateAssociatedTokenIdempotentInstruction,
} from '@solana-program/token';

export const TOKEN_PROGRAM_ID = new PublicKey(TOKEN_PROGRAM_ADDRESS);
const associatedProgram = new PublicKey(ASSOCIATED_TOKEN_PROGRAM_ADDRESS);
export const MINT_SIZE = getMintSize();
export const ACCOUNT_SIZE = getTokenSize();
export class TokenAccountNotFoundError extends Error {}

export function getAssociatedTokenAddressSync(mint, owner) {
  if (!PublicKey.isOnCurve(owner.toBytes())) throw new Error('수취 지갑 주소를 확인하세요.');
  return PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM_ID.toBuffer(), mint.toBuffer()], associatedProgram)[0];
}
const signer = key => createNoopSigner(key.toBase58());
function legacy(ix) {
  return new TransactionInstruction({ programId: new PublicKey(ix.programAddress), data: Buffer.from(ix.data),
    keys: ix.accounts.map(a => ({ pubkey: new PublicKey(a.address), isSigner: isSignerRole(a.role), isWritable: isWritableRole(a.role) })) });
}
export function createAssociatedTokenAccountIdempotentInstruction(payer, ata, owner, mint) {
  return legacy(getCreateAssociatedTokenIdempotentInstruction({ payer: signer(payer), ata: ata.toBase58(), owner: owner.toBase58(), mint: mint.toBase58() }));
}
export function createTransferCheckedInstruction(source, mint, destination, authority, amount, decimals) {
  return legacy(getTransferCheckedInstruction({ source: source.toBase58(), mint: mint.toBase58(), destination: destination.toBase58(), authority: signer(authority), amount, decimals }));
}
export function createInitializeMint2Instruction(mint, decimals, authority, freeze) {
  return legacy(getInitializeMint2Instruction({ mint: mint.toBase58(), decimals, mintAuthority: authority.toBase58(), freezeAuthority: freeze?.toBase58() ?? null }));
}
export function createMintToInstruction(mint, to, authority, amount) {
  return legacy(getMintToInstruction({ mint: mint.toBase58(), token: to.toBase58(), mintAuthority: signer(authority), amount }));
}
async function accountBytes(connection, address, commitment, size) {
  const info = await connection.getAccountInfo(address, commitment);
  if (!info) throw new TokenAccountNotFoundError('토큰 계정이 없습니다.');
  if (!TOKEN_PROGRAM_ID.equals(info.owner) || info.data.length !== size) throw new Error('토큰 계정의 프로그램과 형식을 확인하세요.');
  return info.data;
}
export async function getAccount(connection, address, commitment) {
  const a = getTokenDecoder().decode(await accountBytes(connection, address, commitment, ACCOUNT_SIZE));
  return { mint: new PublicKey(a.mint), owner: new PublicKey(a.owner), amount: a.amount, isInitialized: a.state !== 0 };
}
export async function getMint(connection, address, commitment) {
  const a = getMintDecoder().decode(await accountBytes(connection, address, commitment, MINT_SIZE));
  const authority = unwrapOption(a.mintAuthority);
  return { decimals: a.decimals, mintAuthority: authority ? new PublicKey(authority) : null };
}
