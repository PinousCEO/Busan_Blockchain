import { PublicKey } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from './token.js';

const memoProgram='MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const same=(ok,reason)=>{if (!ok) throw new Error(reason);};
export const receiptKinds=['escrow_open','contract_award','revenue_in','asset_proceeds','deposit','spend','refund','withdrawal','distribution','surplus_return','liquidation','liability'];

export function checkTransaction(raw,expected) {
  const {kind,ventureId,ref,signature,mint,escrow,payer,wallet,amount,proof}=expected;
  same(raw.meta && raw.meta.err===null && raw.transaction.signatures[0]===signature,'거래 서명 또는 실행 결과가 일치하지 않습니다.');
  const msg=raw.transaction.message;
  const keys=msg.getAccountKeys({accountKeysFromLookups:raw.meta.loadedAddresses});
  const address=i=>keys.get(i)?.toBase58();
  const signed=key=>Array.from({length:msg.header.numRequiredSignatures},(_,i)=>address(i)).includes(key);
  same(address(0)===payer,'프로젝트 수수료 서명이 다릅니다.');
  const instructions=msg.compiledInstructions;
  const matching=id=>instructions.filter(ix=>address(ix.programIdIndex)===id);
  const memos=matching(memoProgram);
  same(memos.length===1,'사업을 식별하는 거래 메모를 확인할 수 없습니다.');
  const memo=JSON.parse(Buffer.from(memos[0].data).toString('utf8'));
  same(memo.v===ventureId && memo.r===ref && memo.k===kind && memo.h===proof.h && memo.i===proof.i,'사업·계약·검수 근거가 거래 메모와 다릅니다.');
  const vault=getAssociatedTokenAddressSync(new PublicKey(mint),new PublicKey(escrow)).toBase58();
  if (kind==='escrow_open') {
    const ata=matching('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
    same(ref===vault && amount===0 && instructions.length===2 && ata.length===1 && Buffer.from(ata[0].data).equals(Buffer.from([1])),'사업 금고 개설 명령이 다릅니다.');
    const accounts=ata[0].accountKeyIndexes;
    same([payer,vault,escrow,mint,'11111111111111111111111111111111',TOKEN_PROGRAM_ID.toBase58()].every((k,i)=>address(accounts[i])===k),'개설된 토큰 계정 또는 출금 권한이 다릅니다.');
    const opened=raw.meta.postTokenBalances?.find(b=>b.accountIndex===accounts[1]);
    same(opened?.mint===mint && opened.owner===escrow,'개설 뒤의 금고 소유자가 다릅니다.');
    return {vault,signer:payer,authority:escrow,amount:0};
  }
  if (kind==='revenue_in' || kind==='asset_proceeds') {
    const tokens=matching(TOKEN_PROGRAM_ID.toBase58());
    same(tokens.length===1 && wallet===vault,'금고에 기록된 테스트 자산 발행 명세가 다릅니다.');
    const issue=tokens[0], data=Buffer.from(issue.data), accounts=issue.accountKeyIndexes;
    same(data.length===9 && data[0]===7 && data.readBigUInt64LE(1)===BigInt(amount) && [mint,vault,payer].every((k,i)=>address(accounts[i])===k),'발행 금액·토큰·발행 권한이 다릅니다.');
    const before=raw.meta.preTokenBalances?.find(b=>b.accountIndex===accounts[1]), after=raw.meta.postTokenBalances?.find(b=>b.accountIndex===accounts[1]);
    same(after?.owner===escrow && after.mint===mint && BigInt(after.uiTokenAmount.amount)-BigInt(before?.uiTokenAmount.amount || 0)===BigInt(amount),'발행 후 금고 잔액이 일치하지 않습니다.');
    return {vault,signer:payer,amount,issued:true};
  }
  if (kind==='contract_award') {
    same(amount===0 && proof.h && instructions.length===1 && signed(escrow) && memos[0].accountKeyIndexes.some(i=>address(i)===escrow),'금고 권한의 낙찰 서명과 일치하지 않습니다.');
    return {vault,signer:escrow,amount:0,contractHash:memo.h,inspectionHash:null};
  }
  const deposit=kind==='deposit';
  const ata=getAssociatedTokenAddressSync(new PublicKey(mint),new PublicKey(wallet)).toBase58();
  const [source,destination,authority]=deposit?[ata,vault,wallet]:[vault,ata,escrow];
  const token=matching(TOKEN_PROGRAM_ID.toBase58());
  same(token.length===1 && signed(authority),'토큰 이체 서명자를 확인할 수 없습니다.');
  const ix=token[0], data=Buffer.from(ix.data), accounts=ix.accountKeyIndexes;
  same(data.length===10 && data[0]===12 && data[9]===0 && data.readBigUInt64LE(1)===BigInt(amount),'SPL 이체 금액 또는 소수 자릿수가 다릅니다.');
  same(accounts.length===4 && [source,mint,destination,authority].every((key,i)=>address(accounts[i])===key),'출금 계정·토큰·수취 계정이 지급 조건과 다릅니다.');
  const balances=(list,index)=>list?.find(entry=>entry.accountIndex===index);
  function delta(index,owner) {
    const before=balances(raw.meta.preTokenBalances,index), after=balances(raw.meta.postTokenBalances,index);
    same(after?.mint===mint && after.owner===owner && (!before || before.mint===mint && before.owner===owner),'금고 또는 지갑 잔액의 토큰과 소유자가 다릅니다.');
    return BigInt(after.uiTokenAmount.amount)-BigInt(before?.uiTokenAmount.amount || 0);
  }
  same(delta(accounts[0],authority)===-BigInt(amount) && delta(accounts[2],deposit?escrow:wallet)===BigInt(amount),'거래 전후 토큰 잔액 변동이 이체 금액과 다릅니다.');
  return {vault,source,destination,wallet,signer:authority,amount,contractHash:memo.h || null,inspectionHash:memo.i || null};
}
