//! Gachi 사업 금고(venture-vault)
//!
//! 사업마다 금고 하나. 금고의 토큰 계좌는 이 프로그램의 PDA가 소유하므로 어떤 개인 키로도 직접 꺼낼 수 없다.
//! 돈이 금고를 나가는 길은 두 가지뿐이다.
//!   1. 지출(execute_spend): 운영자가 올린 지출안(수취 계좌·금액 고정)을 예치액 과반의 참여자가 자기 지갑으로 승인했을 때만.
//!   2. 환급(refund): 사업이 중단된 뒤, 각 참여자의 원래 지갑이 소유한 토큰 계좌로만. 금액은 남은 잔액 × 내 예치액 ÷ 전체 예치액.
//! 운영자(authority)는 지출안을 올리고 사업을 중단할 수 있을 뿐, 수취인을 바꾸거나 승인 없이 출금할 수 없다.
//!
//! 승인 기준을 사람 수가 아니라 예치액으로 둔 이유: 지갑은 누구나 여러 개 만들 수 있어서, 사람 수 기준이면
//! 소액 지갑 여러 개로 과반을 만들 수 있다.

#![no_std]

use pinocchio::{
    account_info::AccountInfo,
    instruction::{AccountMeta, Instruction, Seed, Signer},
    program::invoke_signed,
    program_error::ProgramError,
    pubkey::{find_program_address, Pubkey},
    sysvars::{rent::Rent, Sysvar},
    ProgramResult,
};

pinocchio::program_entrypoint!(process_instruction);
pinocchio::no_allocator!();
pinocchio::nostd_panic_handler!();

/// SPL Token 프로그램(TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA)
pub const TOKEN_PROGRAM: Pubkey = [
    6, 221, 246, 225, 215, 101, 161, 147, 217, 203, 225, 70, 206, 235, 121, 172, 28, 180, 133, 237, 95, 91, 55, 145, 58, 140, 245, 133,
    126, 255, 0, 169,
];
/// System 프로그램(11111111111111111111111111111111)
pub const SYSTEM_PROGRAM: Pubkey = [0; 32];

const TOKEN_ACCOUNT_LEN: usize = 165;
pub const VENTURE_LEN: usize = 176;
pub const POSITION_LEN: usize = 80;
pub const SPEND_LEN: usize = 128;
pub const APPROVAL_LEN: usize = 8;

const TAG_VENTURE: u8 = 1;
const TAG_POSITION: u8 = 2;
const TAG_SPEND: u8 = 3;
const TAG_APPROVAL: u8 = 4;

const OPEN: u8 = 0;
const HALTED: u8 = 1;
const EXECUTED: u8 = 1;

/// 프로그램 오류 번호(거래가 거부된 이유)
#[repr(u32)]
pub enum VaultError {
    BadInstruction = 1,
    NotAuthority = 2,
    WrongAccount = 3,
    VentureHalted = 4,
    VentureNotHalted = 5,
    ZeroAmount = 6,
    NoPosition = 7,
    NotEnoughApproval = 8,
    SpendClosed = 9,
    WrongPayee = 10,
    AlreadyRefunded = 11,
    NotDepositorAccount = 12,
    Overflow = 13,
    AlreadyApproved = 14,
}
fn err(e: VaultError) -> ProgramError {
    ProgramError::Custom(e as u32)
}

// ── 바이트 읽기·쓰기 ─────────────────────────────────────────
fn u64_at(d: &[u8], o: usize) -> u64 {
    let mut b = [0u8; 8];
    b.copy_from_slice(&d[o..o + 8]);
    u64::from_le_bytes(b)
}
fn put_u64(d: &mut [u8], o: usize, v: u64) {
    d[o..o + 8].copy_from_slice(&v.to_le_bytes());
}
fn key_at(d: &[u8], o: usize) -> Pubkey {
    let mut k = [0u8; 32];
    k.copy_from_slice(&d[o..o + 32]);
    k
}

// ── 계정 확인 ────────────────────────────────────────────────
fn signer(a: &AccountInfo) -> ProgramResult {
    if a.is_signer() { Ok(()) } else { Err(ProgramError::MissingRequiredSignature) }
}
fn is_key(a: &AccountInfo, k: &Pubkey) -> ProgramResult {
    if a.key() == k { Ok(()) } else { Err(err(VaultError::WrongAccount)) }
}
/// 이 프로그램이 만든 계정인지(소유자·종류·길이)
fn owned(a: &AccountInfo, program_id: &Pubkey, tag: u8, len: usize) -> Result<(), ProgramError> {
    if !a.is_owned_by(program_id) || a.data_len() != len {
        return Err(err(VaultError::WrongAccount));
    }
    let d = a.try_borrow_data()?;
    if d[0] != tag { return Err(err(VaultError::WrongAccount)); }
    Ok(())
}

/// PDA 계정을 만든다. 누가 미리 소액을 보내 두었어도(주소 선점) 만들 수 있게 세 단계로 처리한다.
fn create_pda(payer: &AccountInfo, target: &AccountInfo, system: &AccountInfo, space: usize, owner: &Pubkey, seeds: &[Seed]) -> ProgramResult {
    is_key(system, &SYSTEM_PROGRAM)?;
    let need = Rent::get()?.minimum_balance(space);
    let have = target.lamports();
    let signers = [Signer::from(seeds)];
    if have == 0 {
        let mut data = [0u8; 52];
        data[4..12].copy_from_slice(&need.to_le_bytes());
        data[12..20].copy_from_slice(&(space as u64).to_le_bytes());
        data[20..52].copy_from_slice(owner);
        let metas = [AccountMeta::writable_signer(payer.key()), AccountMeta::writable_signer(target.key())];
        return invoke_signed(&Instruction { program_id: &SYSTEM_PROGRAM, data: &data, accounts: &metas }, &[payer, target], &signers);
    }
    if have < need {
        let mut data = [0u8; 12];
        data[0] = 2; // Transfer
        data[4..12].copy_from_slice(&(need - have).to_le_bytes());
        let metas = [AccountMeta::writable_signer(payer.key()), AccountMeta::writable(target.key())];
        invoke_signed(&Instruction { program_id: &SYSTEM_PROGRAM, data: &data, accounts: &metas }, &[payer, target], &[])?;
    }
    let mut alloc = [0u8; 12];
    alloc[0] = 8; // Allocate
    alloc[4..12].copy_from_slice(&(space as u64).to_le_bytes());
    let meta = [AccountMeta::writable_signer(target.key())];
    invoke_signed(&Instruction { program_id: &SYSTEM_PROGRAM, data: &alloc, accounts: &meta }, &[target], &signers)?;
    let mut assign = [0u8; 36];
    assign[0] = 1; // Assign
    assign[4..36].copy_from_slice(owner);
    invoke_signed(&Instruction { program_id: &SYSTEM_PROGRAM, data: &assign, accounts: &meta }, &[target], &signers)
}

/// SPL Token Transfer. `signers`가 비어 있으면 거래에 서명한 지갑(예치자)의 권한으로 옮긴다.
fn token_transfer(token: &AccountInfo, from: &AccountInfo, to: &AccountInfo, authority: &AccountInfo, amount: u64, signers: &[Signer]) -> ProgramResult {
    is_key(token, &TOKEN_PROGRAM)?;
    let mut data = [0u8; 9];
    data[0] = 3;
    data[1..9].copy_from_slice(&amount.to_le_bytes());
    let metas = [AccountMeta::writable(from.key()), AccountMeta::writable(to.key()), AccountMeta::readonly_signer(authority.key())];
    invoke_signed(&Instruction { program_id: &TOKEN_PROGRAM, data: &data, accounts: &metas }, &[from, to, authority], signers)
}

/// 금고 토큰 계좌의 현재 잔액
fn token_amount(a: &AccountInfo) -> Result<u64, ProgramError> {
    if !a.is_owned_by(&TOKEN_PROGRAM) || a.data_len() != TOKEN_ACCOUNT_LEN { return Err(err(VaultError::WrongAccount)); }
    Ok(u64_at(&a.try_borrow_data()?, 64))
}

struct Venture { bump: u8, state: u8, authority: Pubkey, vault: Pubkey, deposited: u64, seed: [u8; 32] }
fn read_venture(a: &AccountInfo, program_id: &Pubkey) -> Result<Venture, ProgramError> {
    owned(a, program_id, TAG_VENTURE, VENTURE_LEN)?;
    let d = a.try_borrow_data()?;
    let mut seed = [0u8; 32];
    seed.copy_from_slice(&d[144..176]);
    Ok(Venture { bump: d[1], state: d[3], authority: key_at(&d, 8), vault: key_at(&d, 72), deposited: u64_at(&d, 104), seed })
}
fn add_u64(a: &AccountInfo, o: usize, v: u64) -> ProgramResult {
    let mut d = a.try_borrow_mut_data()?;
    let n = u64_at(&d, o).checked_add(v).ok_or(err(VaultError::Overflow))?;
    put_u64(&mut d, o, n);
    Ok(())
}

pub fn process_instruction(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let (tag, rest) = data.split_first().ok_or(err(VaultError::BadInstruction))?;
    match *tag {
        0 => init_venture(program_id, accounts, rest),
        1 => deposit(program_id, accounts, rest),
        2 => propose_spend(program_id, accounts, rest),
        3 => approve_spend(program_id, accounts),
        4 => execute_spend(program_id, accounts),
        5 => halt(program_id, accounts),
        6 => refund(program_id, accounts),
        _ => Err(err(VaultError::BadInstruction)),
    }
}

/// 0. 사업 금고 개설 — [운영자(서명), 사업, 금고 토큰 계좌, 토큰 발행 계정, System, Token]
fn init_venture(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [authority, venture, vault, mint, system, token] = accounts else { return Err(ProgramError::NotEnoughAccountKeys) };
    if data.len() != 32 { return Err(err(VaultError::BadInstruction)); }
    signer(authority)?;
    is_key(token, &TOKEN_PROGRAM)?;
    let (venture_key, bump) = find_program_address(&[b"venture", data], program_id);
    is_key(venture, &venture_key)?;
    let (vault_key, vault_bump) = find_program_address(&[b"vault", venture_key.as_ref()], program_id);
    is_key(vault, &vault_key)?;
    if venture.data_len() != 0 { return Err(ProgramError::AccountAlreadyInitialized); }

    let b = [bump];
    create_pda(authority, venture, system, VENTURE_LEN, program_id, &[Seed::from(b"venture".as_ref()), Seed::from(data), Seed::from(b.as_ref())])?;
    let vb = [vault_bump];
    create_pda(authority, vault, system, TOKEN_ACCOUNT_LEN, &TOKEN_PROGRAM, &[Seed::from(b"vault".as_ref()), Seed::from(venture_key.as_ref()), Seed::from(vb.as_ref())])?;
    // InitializeAccount3: 금고 토큰 계좌의 소유자를 사업 PDA로 둔다
    let mut init = [0u8; 33];
    init[0] = 18;
    init[1..33].copy_from_slice(&venture_key);
    let metas = [AccountMeta::writable(vault.key()), AccountMeta::readonly(mint.key())];
    invoke_signed(&Instruction { program_id: &TOKEN_PROGRAM, data: &init, accounts: &metas }, &[vault, mint], &[])?;

    let mut d = venture.try_borrow_mut_data()?;
    d[0] = TAG_VENTURE;
    d[1] = bump;
    d[2] = vault_bump;
    d[3] = OPEN;
    d[8..40].copy_from_slice(authority.key());
    d[40..72].copy_from_slice(mint.key());
    d[72..104].copy_from_slice(&vault_key);
    d[144..176].copy_from_slice(data);
    Ok(())
}

/// 1. 예치 — [예치자(서명), 수수료 지갑(서명), 사업, 금고, 예치자 토큰 계좌, 내 예치 기록, System, Token]
fn deposit(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [depositor, payer, venture, vault, source, position, system, token] = accounts else { return Err(ProgramError::NotEnoughAccountKeys) };
    if data.len() != 8 { return Err(err(VaultError::BadInstruction)); }
    let amount = u64_at(data, 0);
    if amount == 0 { return Err(err(VaultError::ZeroAmount)); }
    signer(depositor)?;
    signer(payer)?;
    let v = read_venture(venture, program_id)?;
    if v.state != OPEN { return Err(err(VaultError::VentureHalted)); }
    is_key(vault, &v.vault)?;
    let (position_key, bump) = find_program_address(&[b"position", venture.key().as_ref(), depositor.key().as_ref()], program_id);
    is_key(position, &position_key)?;

    token_transfer(token, source, vault, depositor, amount, &[])?;

    if position.data_len() == 0 {
        let b = [bump];
        create_pda(payer, position, system, POSITION_LEN, program_id, &[Seed::from(b"position".as_ref()), Seed::from(venture.key().as_ref()), Seed::from(depositor.key().as_ref()), Seed::from(b.as_ref())])?;
        let mut d = position.try_borrow_mut_data()?;
        d[0] = TAG_POSITION;
        d[1] = bump;
        d[8..40].copy_from_slice(venture.key());
        d[40..72].copy_from_slice(depositor.key());
        drop(d);
        let mut vd = venture.try_borrow_mut_data()?;
        let n = u32::from_le_bytes([vd[4], vd[5], vd[6], vd[7]]).checked_add(1).ok_or(err(VaultError::Overflow))?;
        vd[4..8].copy_from_slice(&n.to_le_bytes());
    } else {
        owned(position, program_id, TAG_POSITION, POSITION_LEN)?;
    }
    add_u64(position, 72, amount)?;
    add_u64(venture, 104, amount)
}

/// 2. 지출안 등록 — [운영자(서명), 사업, 지출안, 수취 토큰 계좌, System]
///    수취 계좌와 금액, 근거 문서의 해시가 여기서 고정된다. 바꾸려면 새 지출안을 올려 다시 승인받아야 한다.
fn propose_spend(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [authority, venture, spend, payee, system] = accounts else { return Err(ProgramError::NotEnoughAccountKeys) };
    if data.len() != 48 { return Err(err(VaultError::BadInstruction)); }
    let amount = u64_at(data, 8);
    if amount == 0 { return Err(err(VaultError::ZeroAmount)); }
    signer(authority)?;
    let v = read_venture(venture, program_id)?;
    if &v.authority != authority.key() { return Err(err(VaultError::NotAuthority)); }
    if v.state != OPEN { return Err(err(VaultError::VentureHalted)); }
    let (spend_key, bump) = find_program_address(&[b"spend", venture.key().as_ref(), &data[0..8]], program_id);
    is_key(spend, &spend_key)?;
    if spend.data_len() != 0 { return Err(ProgramError::AccountAlreadyInitialized); }
    let b = [bump];
    create_pda(authority, spend, system, SPEND_LEN, program_id, &[Seed::from(b"spend".as_ref()), Seed::from(venture.key().as_ref()), Seed::from(&data[0..8]), Seed::from(b.as_ref())])?;
    let mut d = spend.try_borrow_mut_data()?;
    d[0] = TAG_SPEND;
    d[1] = bump;
    d[8..40].copy_from_slice(venture.key());
    d[40..72].copy_from_slice(payee.key());
    d[72..80].copy_from_slice(&data[8..16]);
    d[80..88].copy_from_slice(&data[0..8]);
    d[96..128].copy_from_slice(&data[16..48]);
    Ok(())
}

/// 3. 지출 승인 — [예치자(서명), 수수료 지갑(서명), 사업, 내 예치 기록, 지출안, 승인 기록, System]
///    예치자 한 명이 지출안 하나에 한 번만 승인할 수 있고, 승인의 무게는 그 사람의 예치액이다.
fn approve_spend(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let [depositor, payer, venture, position, spend, approval, system] = accounts else { return Err(ProgramError::NotEnoughAccountKeys) };
    signer(depositor)?;
    signer(payer)?;
    let v = read_venture(venture, program_id)?;
    if v.state != OPEN { return Err(err(VaultError::VentureHalted)); }
    owned(position, program_id, TAG_POSITION, POSITION_LEN)?;
    let weight = {
        let d = position.try_borrow_data()?;
        if &key_at(&d, 8) != venture.key() || &key_at(&d, 40) != depositor.key() { return Err(err(VaultError::NoPosition)); }
        u64_at(&d, 72)
    };
    if weight == 0 { return Err(err(VaultError::NoPosition)); }
    owned(spend, program_id, TAG_SPEND, SPEND_LEN)?;
    {
        let d = spend.try_borrow_data()?;
        if &key_at(&d, 8) != venture.key() { return Err(err(VaultError::WrongAccount)); }
        if d[2] != OPEN { return Err(err(VaultError::SpendClosed)); }
    }
    let (approval_key, bump) = find_program_address(&[b"approval", spend.key().as_ref(), depositor.key().as_ref()], program_id);
    is_key(approval, &approval_key)?;
    if approval.data_len() != 0 { return Err(err(VaultError::AlreadyApproved)); }
    let b = [bump];
    create_pda(payer, approval, system, APPROVAL_LEN, program_id, &[Seed::from(b"approval".as_ref()), Seed::from(spend.key().as_ref()), Seed::from(depositor.key().as_ref()), Seed::from(b.as_ref())])?;
    {
        let mut d = approval.try_borrow_mut_data()?;
        d[0] = TAG_APPROVAL;
        d[1] = bump;
    }
    {
        let mut d = spend.try_borrow_mut_data()?;
        let n = u32::from_le_bytes([d[4], d[5], d[6], d[7]]).checked_add(1).ok_or(err(VaultError::Overflow))?;
        d[4..8].copy_from_slice(&n.to_le_bytes());
    }
    add_u64(spend, 88, weight)
}

/// 4. 지출 집행 — [사업, 금고, 지출안, 수취 토큰 계좌, Token]
///    누구나 호출할 수 있다. 승인 예치액이 전체 예치액의 과반인지, 수취 계좌가 지출안과 같은지는 프로그램이 확인한다.
fn execute_spend(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let [venture, vault, spend, payee, token] = accounts else { return Err(ProgramError::NotEnoughAccountKeys) };
    let v = read_venture(venture, program_id)?;
    if v.state != OPEN { return Err(err(VaultError::VentureHalted)); }
    is_key(vault, &v.vault)?;
    owned(spend, program_id, TAG_SPEND, SPEND_LEN)?;
    let amount = {
        let d = spend.try_borrow_data()?;
        if &key_at(&d, 8) != venture.key() { return Err(err(VaultError::WrongAccount)); }
        if d[2] != OPEN { return Err(err(VaultError::SpendClosed)); }
        if &key_at(&d, 40) != payee.key() { return Err(err(VaultError::WrongPayee)); }
        let approved = u64_at(&d, 88) as u128;
        if approved * 2 <= v.deposited as u128 { return Err(err(VaultError::NotEnoughApproval)); }
        u64_at(&d, 72)
    };
    let b = [v.bump];
    let seeds = [Seed::from(b"venture".as_ref()), Seed::from(v.seed.as_ref()), Seed::from(b.as_ref())];
    token_transfer(token, vault, payee, venture, amount, &[Signer::from(&seeds)])?;
    spend.try_borrow_mut_data()?[2] = EXECUTED;
    add_u64(venture, 112, amount)
}

/// 5. 사업 중단 — [운영자(서명), 사업, 금고]
///    그 시점의 금고 잔액과 전체 예치액을 고정한다. 이후에는 환급만 가능하다.
fn halt(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let [authority, venture, vault] = accounts else { return Err(ProgramError::NotEnoughAccountKeys) };
    signer(authority)?;
    let v = read_venture(venture, program_id)?;
    if &v.authority != authority.key() { return Err(err(VaultError::NotAuthority)); }
    if v.state != OPEN { return Err(err(VaultError::VentureHalted)); }
    is_key(vault, &v.vault)?;
    let pool = token_amount(vault)?;
    let mut d = venture.try_borrow_mut_data()?;
    d[3] = HALTED;
    put_u64(&mut d, 120, pool);
    put_u64(&mut d, 128, v.deposited);
    Ok(())
}

/// 6. 환급 — [사업, 금고, 예치 기록, 예치자 토큰 계좌, Token]
///    누구나 호출할 수 있지만 돈은 예치 기록에 적힌 지갑이 소유한 토큰 계좌로만 간다.
///    금액 = 중단 시점 금고 잔액 × 내 예치액 ÷ 전체 예치액
fn refund(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let [venture, vault, position, dest, token] = accounts else { return Err(ProgramError::NotEnoughAccountKeys) };
    let v = read_venture(venture, program_id)?;
    if v.state != HALTED { return Err(err(VaultError::VentureNotHalted)); }
    is_key(vault, &v.vault)?;
    let (pool, base) = {
        let d = venture.try_borrow_data()?;
        (u64_at(&d, 120) as u128, u64_at(&d, 128) as u128)
    };
    owned(position, program_id, TAG_POSITION, POSITION_LEN)?;
    let (depositor, principal) = {
        let d = position.try_borrow_data()?;
        if &key_at(&d, 8) != venture.key() { return Err(err(VaultError::NoPosition)); }
        if d[2] != 0 { return Err(err(VaultError::AlreadyRefunded)); }
        (key_at(&d, 40), u64_at(&d, 72) as u128)
    };
    // 받는 계좌가 예치자 본인 소유의 토큰 계좌인지 확인한다
    if !dest.is_owned_by(&TOKEN_PROGRAM) || dest.data_len() != TOKEN_ACCOUNT_LEN { return Err(err(VaultError::NotDepositorAccount)); }
    if key_at(&dest.try_borrow_data()?, 32) != depositor { return Err(err(VaultError::NotDepositorAccount)); }
    if base == 0 { return Err(err(VaultError::ZeroAmount)); }
    let amount = u64::try_from(pool * principal / base).map_err(|_| err(VaultError::Overflow))?;
    position.try_borrow_mut_data()?[2] = 1;
    if amount > 0 {
        let b = [v.bump];
        let seeds = [Seed::from(b"venture".as_ref()), Seed::from(v.seed.as_ref()), Seed::from(b.as_ref())];
        token_transfer(token, vault, dest, venture, amount, &[Signer::from(&seeds)])?;
    }
    add_u64(venture, 136, amount)
}
