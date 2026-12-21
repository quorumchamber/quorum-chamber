//! Quorum: the on-chain half of one large model held by many machines.
//!
//! A mixture-of-experts model answers every token with a few experts per layer. GLM-5.2 has 75 expert layers of
//! 256 experts each: 19,200 seats. Your machine keeps the words, the attention and the router; seat holders keep
//! the experts in memory and answer when the router calls them.
//!
//! On chain:
//! - A model lists its shape and the Merkle root of its expert weights, and marks its most-called seats as the
//!   front bench.
//! - A node claims seats with a bitmap. Once the network token exists, a node may hold `seat_unit` tokens per seat
//!   and `front_min` tokens before it sits on the front bench. Nothing is locked: the program reads the wallet's
//!   balance when seats are claimed and again every time money moves to the node.
//! - A user opens one tab (a USDC deposit and a session key) and pays every node from it. The session key signs a
//!   running total per node. A node redeems its highest voucher whenever it likes, and only into its own wallet.
//!
//! The program keeps no share: a redeem can only move money from a tab's vault to a node wallet, and closing a tab
//! returns whatever is left in the vault to the user.

use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token_interface::{self, CloseAccount, Mint, TokenAccount, TokenInterface, TransferChecked};

pub mod voucher;

declare_id!("GhCsXjfVD7nZdTnwYTYBMG2LpvATy7i6Ht1e5NVWr5jK");

pub const CONFIG_SEED: &[u8] = b"config";
pub const MODEL_SEED: &[u8] = b"model";
pub const NODE_SEED: &[u8] = b"node";
pub const TAB_SEED: &[u8] = b"tab";
pub const SLIP_SEED: &[u8] = b"slip";

pub const MAX_ENDPOINT: usize = 120;
pub const MAX_BITMAP: usize = 4096;
pub const MIN_GRACE_SECS: i64 = 10 * 60;
pub const MAX_GRACE_SECS: i64 = 7 * 86_400;
pub const MAX_DISCOUNT_BP: u16 = 5_000;

pub const MODEL_FIXED: usize = 2 + 32 + 32 + 2 + 2 + 2 + 1 + 4 + 4 + 1 + 4 + 4 + 4 + 8 + 1;
pub const NODE_FIXED: usize = 32 + 32 + 32 + 4 + MAX_ENDPOINT + 1 + 4 + 4 + 4 + 1 + 8 + 8 + 8 + 8 + 1;

#[program]
pub mod quorum {
    use super::*;

    /// Only the program's upgrade authority may initialize, so no one can race the deploy and claim the config.
    pub fn initialize(ctx: Context<Initialize>, args: ParamsArgs) -> Result<()> {
        check_params(&args)?;
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key();
        c.pending_admin = Pubkey::default();
        c.settle_mint = ctx.accounts.settle_mint.key();
        c.seat_mint = Pubkey::default();
        apply_params(c, &args);
        c.models = 0;
        c.nodes = 0;
        c.tabs = 0;
        c.settled = 0;
        c.bump = ctx.bumps.config;
        emit!(ParamsChanged { args });
        Ok(())
    }

    pub fn set_params(ctx: Context<AdminOnly>, args: ParamsArgs) -> Result<()> {
        check_params(&args)?;
        apply_params(&mut ctx.accounts.config, &args);
        emit!(ParamsChanged { args });
        Ok(())
    }

    /// The seat mint is the network token, which does not exist when the program is deployed. It can be set once.
    /// From then on every seat claim and every redeem reads the node wallet's balance of it.
    pub fn set_seat_mint(ctx: Context<SetSeatMint>) -> Result<()> {
        let c = &mut ctx.accounts.config;
        require_keys_eq!(c.seat_mint, Pubkey::default(), QuorumError::SeatMintSet);
        c.seat_mint = ctx.accounts.seat_mint.key();
        emit!(SeatMintSet { seat_mint: c.seat_mint });
        Ok(())
    }

    pub fn propose_admin(ctx: Context<AdminOnly>, next: Pubkey) -> Result<()> {
        ctx.accounts.config.pending_admin = next;
        Ok(())
    }

    pub fn accept_admin(ctx: Context<AcceptAdmin>) -> Result<()> {
        let c = &mut ctx.accounts.config;
        c.admin = c.pending_admin;
        c.pending_admin = Pubkey::default();
        Ok(())
    }

    /// Seat a model: its shape and the root of the Merkle tree over its expert weight hashes, in seat order.
    pub fn create_model(ctx: Context<CreateModel>, args: ModelArgs) -> Result<()> {
        let seats = args.seat_count()?;
        let m = &mut ctx.accounts.model;
        m.id = args.id;
        m.name = args.name;
        m.weights_root = args.weights_root;
        m.layers = args.layers;
        m.dense_layers = args.dense_layers;
        m.experts = args.experts;
        m.top_k = args.top_k;
        m.hidden = args.hidden;
        m.expert_bytes = args.expert_bytes;
        m.active = true;
        m.front = vec![0u8; bitmap_len(seats)];
        m.front_count = 0;
        m.nodes = 0;
        m.seats = 0;
        m.bump = ctx.bumps.model;
        ctx.accounts.config.models += 1;
        emit!(ModelCreated { model: m.key(), id: args.id, seats, weights_root: args.weights_root });
        Ok(())
    }

    /// Mark the front bench: the seats the router calls most, measured over a public prompt set.
    pub fn set_front(ctx: Context<AdminModel>, offset: u32, bits: Vec<u8>) -> Result<()> {
        let m = &mut ctx.accounts.model;
        let seats = m.seat_count();
        write_bits(&mut m.front, seats, offset as usize, &bits)?;
        m.front_count = popcount(&m.front);
        emit!(FrontSet { model: m.key(), front_count: m.front_count });
        Ok(())
    }

    pub fn set_model_active(ctx: Context<AdminModel>, active: bool) -> Result<()> {
        ctx.accounts.model.active = active;
        Ok(())
    }

    /// Anyone can list a node for a model. It holds no seats until it claims some.
    pub fn register_node(ctx: Context<RegisterNode>, node_key: Pubkey, endpoint: String, region: u8) -> Result<()> {
        require!(ctx.accounts.model.active, QuorumError::ModelInactive);
        check_endpoint(&endpoint)?;
        let seats = ctx.accounts.model.seat_count();
        let now = Clock::get()?.unix_timestamp;
        let n = &mut ctx.accounts.node;
        n.authority = ctx.accounts.authority.key();
        n.node_key = node_key;
        n.model = ctx.accounts.model.key();
        n.endpoint = endpoint;
        n.region = region;
        n.seats = vec![0u8; bitmap_len(seats)];
        n.seat_count = 0;
        n.front_count = 0;
        n.active = true;
        n.settled = 0;
        n.redeems = 0;
        n.registered_at = now;
        n.last_settled_at = 0;
        n.bump = ctx.bumps.node;
        ctx.accounts.model.nodes += 1;
        ctx.accounts.config.nodes += 1;
        emit!(NodeRegistered { node: n.key(), authority: n.authority, model: n.model, node_key, endpoint: n.endpoint.clone(), region });
        Ok(())
    }

    pub fn update_node(ctx: Context<UpdateNode>, args: UpdateNodeArgs) -> Result<()> {
        let n = &mut ctx.accounts.node;
        if let Some(k) = args.node_key {
            n.node_key = k;
        }
        if let Some(e) = args.endpoint {
            check_endpoint(&e)?;
            n.endpoint = e;
        }
        if let Some(r) = args.region {
            n.region = r;
        }
        if let Some(a) = args.active {
            n.active = a;
        }
        emit!(NodeUpdated { node: n.key(), node_key: n.node_key, endpoint: n.endpoint.clone(), region: n.region, active: n.active });
        Ok(())
    }

    /// Claim or release seats by writing a slice of the node's seat bitmap. After the network token exists, the
    /// wallet must hold `seat_unit` per seat, and `front_min` if any claimed seat is on the front bench.
    pub fn set_seats(ctx: Context<SetSeats>, offset: u32, bits: Vec<u8>) -> Result<()> {
        let seats = ctx.accounts.model.seat_count();
        let before = ctx.accounts.node.seat_count;
        {
            let n = &mut ctx.accounts.node;
            write_bits(&mut n.seats, seats, offset as usize, &bits)?;
            n.seat_count = popcount(&n.seats);
            n.front_count = overlap(&n.seats, &ctx.accounts.model.front);
        }
        let held = holdings(&ctx.accounts.config, &ctx.accounts.node.authority, &ctx.accounts.holder_tokens)?;
        require_seated(&ctx.accounts.config, ctx.accounts.node.seat_count, ctx.accounts.node.front_count, held)?;
        let m = &mut ctx.accounts.model;
        m.seats = m.seats.checked_sub(before as u64).and_then(|s| s.checked_add(ctx.accounts.node.seat_count as u64)).ok_or(QuorumError::Overflow)?;
        emit!(SeatsSet { node: ctx.accounts.node.key(), seat_count: ctx.accounts.node.seat_count, front_count: ctx.accounts.node.front_count, held: held.unwrap_or(0) });
        Ok(())
    }

    /// Lock a deposit that can pay any node. `session_key` lives on the user's machine and signs every voucher, so
    /// the wallet signs once per tab. `id` is chosen by the user's machine so tabs never collide.
    pub fn open_tab(ctx: Context<OpenTab>, id: u64, deposit: u64, session_key: Pubkey) -> Result<()> {
        require!(deposit >= ctx.accounts.config.min_deposit && deposit > 0, QuorumError::DepositTooSmall);
        require!(session_key != Pubkey::default(), QuorumError::BadVoucher);
        let a = &ctx.accounts;
        token_interface::transfer_checked(
            CpiContext::new(
                a.token_program.key(),
                TransferChecked { from: a.payer_tokens.to_account_info(), mint: a.mint.to_account_info(), to: a.vault.to_account_info(), authority: a.payer.to_account_info() },
            ),
            deposit,
            a.mint.decimals,
        )?;
        let t = &mut ctx.accounts.tab;
        t.payer = ctx.accounts.payer.key();
        t.session_key = session_key;
        t.mint = ctx.accounts.mint.key();
        t.id = id;
        t.deposit = deposit;
        t.paid = 0;
        t.opened_at = Clock::get()?.unix_timestamp;
        t.closing_at = 0;
        t.bump = ctx.bumps.tab;
        ctx.accounts.config.tabs += 1;
        emit!(TabOpened { tab: t.key(), payer: t.payer, session_key, deposit });
        Ok(())
    }

    pub fn top_up(ctx: Context<TopUp>, amount: u64) -> Result<()> {
        require!(amount > 0, QuorumError::ZeroAmount);
        require!(ctx.accounts.tab.closing_at == 0, QuorumError::TabClosing);
        let a = &ctx.accounts;
        token_interface::transfer_checked(
            CpiContext::new(
                a.token_program.key(),
                TransferChecked { from: a.payer_tokens.to_account_info(), mint: a.mint.to_account_info(), to: a.vault.to_account_info(), authority: a.payer.to_account_info() },
            ),
            amount,
            a.mint.decimals,
        )?;
        let t = &mut ctx.accounts.tab;
        t.deposit = t.deposit.checked_add(amount).ok_or(QuorumError::Overflow)?;
        emit!(TabToppedUp { tab: t.key(), amount, deposit: t.deposit });
        Ok(())
    }

    /// Pay a node up to a voucher's total for that node. Anyone can submit it (usually the node itself) and the money
    /// can only go to the node wallet's own token account. Once the network token exists, the node wallet must still
    /// hold enough for its seats: sell the tokens and the seats stop paying.
    pub fn redeem(ctx: Context<Redeem>, cumulative: u64, usage_hash: [u8; 32]) -> Result<()> {
        let tab_key = ctx.accounts.tab.key();
        let node_key = ctx.accounts.node.key();
        if ctx.accounts.slip.tab == Pubkey::default() {
            let session_key = ctx.accounts.tab.session_key;
            let s = &mut ctx.accounts.slip;
            s.tab = tab_key;
            s.node = node_key;
            s.session_key = session_key;
            s.redeemed = 0;
            s.usage_hash = [0u8; 32];
            s.bump = ctx.bumps.slip;
        }
        let redeemed = ctx.accounts.slip.redeemed;
        require!(cumulative > redeemed, QuorumError::NothingToRedeem);
        let message = voucher::voucher_message(&tab_key, &node_key, cumulative, &usage_hash);
        voucher::require_voucher(&ctx.accounts.instructions, &ctx.accounts.tab.session_key, &message)?;

        let front_now = overlap(&ctx.accounts.node.seats, &ctx.accounts.model.front);
        let held = holdings(&ctx.accounts.config, &ctx.accounts.node.authority, &ctx.accounts.holder_tokens)?;
        require_seated(&ctx.accounts.config, ctx.accounts.node.seat_count, front_now, held)?;

        let pay = (cumulative - redeemed).min(ctx.accounts.vault.amount);
        require!(pay > 0, QuorumError::NothingToRedeem);
        let (payer, id, bump) = (ctx.accounts.tab.payer, ctx.accounts.tab.id, ctx.accounts.tab.bump);
        let idb = id.to_le_bytes();
        let seeds: &[&[u8]] = &[TAB_SEED, payer.as_ref(), &idb, &[bump]];
        let a = &ctx.accounts;
        token_interface::transfer_checked(
            CpiContext::new_with_signer(
                a.token_program.key(),
                TransferChecked { from: a.vault.to_account_info(), mint: a.mint.to_account_info(), to: a.payout.to_account_info(), authority: a.tab.to_account_info() },
                &[seeds],
            ),
            pay,
            a.mint.decimals,
        )?;
        let now = Clock::get()?.unix_timestamp;
        let s = &mut ctx.accounts.slip;
        s.redeemed += pay;
        s.usage_hash = usage_hash;
        let slip_total = s.redeemed;
        let t = &mut ctx.accounts.tab;
        t.paid = t.paid.checked_add(pay).ok_or(QuorumError::Overflow)?;
        let n = &mut ctx.accounts.node;
        n.settled = n.settled.checked_add(pay).ok_or(QuorumError::Overflow)?;
        n.redeems += 1;
        n.last_settled_at = now;
        let c = &mut ctx.accounts.config;
        c.settled = c.settled.checked_add(pay).ok_or(QuorumError::Overflow)?;
        emit!(Redeemed { tab: tab_key, node: node_key, cumulative, paid: pay, redeemed: slip_total, usage_hash });
        Ok(())
    }

    /// The user starts closing a tab. Nodes keep the grace period to redeem their last vouchers.
    pub fn request_close(ctx: Context<PayerTab>) -> Result<()> {
        let grace = ctx.accounts.config.close_grace_secs;
        let t = &mut ctx.accounts.tab;
        require!(t.closing_at == 0, QuorumError::TabClosing);
        t.closing_at = Clock::get()?.unix_timestamp + grace;
        emit!(TabCloseRequested { tab: t.key(), closing_at: t.closing_at });
        Ok(())
    }

    /// After the grace period, return what no node redeemed to the user and close the tab.
    pub fn close_tab(ctx: Context<CloseTab>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let (payer, id, bump, closing_at, deposit, paid) = {
            let t = &ctx.accounts.tab;
            (t.payer, t.id, t.bump, t.closing_at, t.deposit, t.paid)
        };
        require!(closing_at != 0 && now >= closing_at, QuorumError::TooEarly);
        let refund = ctx.accounts.vault.amount;
        let idb = id.to_le_bytes();
        let seeds: &[&[u8]] = &[TAB_SEED, payer.as_ref(), &idb, &[bump]];
        let a = &ctx.accounts;
        if refund > 0 {
            token_interface::transfer_checked(
                CpiContext::new_with_signer(
                    a.token_program.key(),
                    TransferChecked { from: a.vault.to_account_info(), mint: a.mint.to_account_info(), to: a.payer_tokens.to_account_info(), authority: a.tab.to_account_info() },
                    &[seeds],
                ),
                refund,
                a.mint.decimals,
            )?;
        }
        token_interface::close_account(CpiContext::new_with_signer(
            a.token_program.key(),
            CloseAccount { account: a.vault.to_account_info(), destination: a.payer.to_account_info(), authority: a.tab.to_account_info() },
            &[seeds],
        ))?;
        emit!(TabClosed { tab: a.tab.key(), payer, deposit, paid, refund });
        Ok(())
    }

    /// A slip remembers how much one tab has paid one node under one session key. Once its tab is closed the node
    /// takes the rent back.
    pub fn close_slip(ctx: Context<CloseSlip>) -> Result<()> {
        let tab = &ctx.accounts.tab;
        require!(tab.data_is_empty() && tab.lamports() == 0, QuorumError::TabStillOpen);
        let closer = ctx.accounts.closer.key();
        require!(closer == ctx.accounts.node.authority || closer == ctx.accounts.node.node_key, QuorumError::NotNodeOwner);
        Ok(())
    }
}

fn apply_params(c: &mut Config, a: &ParamsArgs) {
    c.close_grace_secs = a.close_grace_secs;
    c.min_deposit = a.min_deposit;
    c.seat_unit = a.seat_unit;
    c.front_min = a.front_min;
    c.price_per_m_calls = a.price_per_m_calls;
    c.tier1_min = a.tier1_min;
    c.tier1_bp = a.tier1_bp;
    c.tier2_min = a.tier2_min;
    c.tier2_bp = a.tier2_bp;
}

fn check_params(a: &ParamsArgs) -> Result<()> {
    require!((MIN_GRACE_SECS..=MAX_GRACE_SECS).contains(&a.close_grace_secs), QuorumError::BadParams);
    require!(a.min_deposit > 0 && a.seat_unit > 0 && a.price_per_m_calls > 0, QuorumError::BadParams);
    require!(a.front_min >= a.seat_unit, QuorumError::BadParams);
    require!(a.tier1_bp <= a.tier2_bp && a.tier2_bp <= MAX_DISCOUNT_BP, QuorumError::BadParams);
    require!(a.tier1_min > 0 && a.tier1_min <= a.tier2_min, QuorumError::BadParams);
    Ok(())
}

fn check_endpoint(e: &str) -> Result<()> {
    require!(!e.is_empty() && e.len() <= MAX_ENDPOINT, QuorumError::BadEndpoint);
    require!(e.bytes().all(|b| b.is_ascii_graphic()), QuorumError::BadEndpoint);
    require!(e.starts_with("https://") || e.starts_with("http://"), QuorumError::BadEndpoint);
    Ok(())
}

pub fn bitmap_len(seats: u32) -> usize {
    (seats as usize).div_ceil(8)
}

pub fn popcount(bits: &[u8]) -> u32 {
    bits.iter().map(|b| b.count_ones()).sum()
}

pub fn overlap(a: &[u8], b: &[u8]) -> u32 {
    a.iter().zip(b.iter()).map(|(x, y)| (x & y).count_ones()).sum()
}

/// Seat `i` is bit `i % 8` of byte `i / 8`. Bits past the last seat are always zero.
fn write_bits(map: &mut [u8], seats: u32, offset: usize, bits: &[u8]) -> Result<()> {
    let end = offset.checked_add(bits.len()).ok_or(QuorumError::BadBitmap)?;
    require!(!bits.is_empty() && end <= map.len(), QuorumError::BadBitmap);
    map[offset..end].copy_from_slice(bits);
    let tail = (seats % 8) as u8;
    if tail != 0 {
        if let Some(last) = map.last_mut() {
            *last &= (1u8 << tail) - 1;
        }
    }
    Ok(())
}

/// The node wallet's balance of the network token, or None before the token exists.
fn holdings(config: &Config, owner: &Pubkey, account: &Option<Box<InterfaceAccount<TokenAccount>>>) -> Result<Option<u64>> {
    if config.seat_mint == Pubkey::default() {
        return Ok(None);
    }
    let acc = account.as_ref().ok_or(QuorumError::HoldingRequired)?;
    require_keys_eq!(acc.mint, config.seat_mint, QuorumError::HoldingRequired);
    require_keys_eq!(acc.owner, *owner, QuorumError::HoldingRequired);
    Ok(Some(acc.amount))
}

fn require_seated(config: &Config, seat_count: u32, front_count: u32, held: Option<u64>) -> Result<()> {
    let Some(held) = held else { return Ok(()) };
    let need = (seat_count as u64).checked_mul(config.seat_unit).ok_or(QuorumError::Overflow)?;
    require!(held >= need, QuorumError::NotEnoughForSeats);
    if front_count > 0 {
        require!(held >= config.front_min, QuorumError::NotEnoughForFrontBench);
    }
    Ok(())
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub pending_admin: Pubkey,
    pub settle_mint: Pubkey,
    pub seat_mint: Pubkey,
    pub close_grace_secs: i64,
    pub min_deposit: u64,
    pub seat_unit: u64,
    pub front_min: u64,
    pub price_per_m_calls: u64,
    pub tier1_min: u64,
    pub tier1_bp: u16,
    pub tier2_min: u64,
    pub tier2_bp: u16,
    pub models: u16,
    pub nodes: u64,
    pub tabs: u64,
    pub settled: u64,
    pub bump: u8,
}

#[account]
pub struct Model {
    pub id: u16,
    pub name: [u8; 32],
    pub weights_root: [u8; 32],
    pub layers: u16,
    pub dense_layers: u16,
    pub experts: u16,
    pub top_k: u8,
    pub hidden: u32,
    pub expert_bytes: u32,
    pub active: bool,
    pub front: Vec<u8>,
    pub front_count: u32,
    pub nodes: u32,
    pub seats: u64,
    pub bump: u8,
}

impl Model {
    pub fn seat_count(&self) -> u32 {
        (self.layers.saturating_sub(self.dense_layers) as u32) * self.experts as u32
    }
}

#[account]
pub struct Node {
    pub authority: Pubkey,
    pub node_key: Pubkey,
    pub model: Pubkey,
    pub endpoint: String,
    pub region: u8,
    pub seats: Vec<u8>,
    pub seat_count: u32,
    pub front_count: u32,
    pub active: bool,
    pub settled: u64,
    pub redeems: u64,
    pub registered_at: i64,
    pub last_settled_at: i64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Tab {
    pub payer: Pubkey,
    pub session_key: Pubkey,
    pub mint: Pubkey,
    pub id: u64,
    pub deposit: u64,
    pub paid: u64,
    pub opened_at: i64,
    pub closing_at: i64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Slip {
    pub tab: Pubkey,
    pub node: Pubkey,
    pub session_key: Pubkey,
    pub redeemed: u64,
    pub usage_hash: [u8; 32],
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy)]
pub struct ParamsArgs {
    pub close_grace_secs: i64,
    pub min_deposit: u64,
    pub seat_unit: u64,
    pub front_min: u64,
    pub price_per_m_calls: u64,
    pub tier1_min: u64,
    pub tier1_bp: u16,
    pub tier2_min: u64,
    pub tier2_bp: u16,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy)]
pub struct ModelArgs {
    pub id: u16,
    pub name: [u8; 32],
    pub weights_root: [u8; 32],
    pub layers: u16,
    pub dense_layers: u16,
    pub experts: u16,
    pub top_k: u8,
    pub hidden: u32,
    pub expert_bytes: u32,
}

impl ModelArgs {
    pub fn seat_count(&self) -> Result<u32> {
        require!(self.layers > self.dense_layers && self.experts > 0, QuorumError::BadModel);
        require!(self.top_k > 0 && self.top_k as u16 <= self.experts && self.hidden > 0, QuorumError::BadModel);
        let seats = (self.layers - self.dense_layers) as u32 * self.experts as u32;
        require!(bitmap_len(seats) <= MAX_BITMAP, QuorumError::BadModel);
        Ok(seats)
    }
    pub fn space(&self) -> usize {
        let seats = (self.layers.saturating_sub(self.dense_layers) as u32) * self.experts as u32;
        8 + MODEL_FIXED + bitmap_len(seats).min(MAX_BITMAP)
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct UpdateNodeArgs {
    pub node_key: Option<Pubkey>,
    pub endpoint: Option<String>,
    pub region: Option<u8>,
    pub active: Option<bool>,
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(constraint = program.programdata_address()? == Some(program_data.key()) @ QuorumError::NotUpgradeAuthority)]
    pub program: Program<'info, crate::program::Quorum>,
    #[account(constraint = program_data.upgrade_authority_address == Some(admin.key()) @ QuorumError::NotUpgradeAuthority)]
    pub program_data: Account<'info, ProgramData>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    pub settle_mint: InterfaceAccount<'info, Mint>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AdminOnly<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ QuorumError::NotAdmin)]
    pub config: Account<'info, Config>,
}

#[derive(Accounts)]
pub struct SetSeatMint<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ QuorumError::NotAdmin)]
    pub config: Account<'info, Config>,
    pub seat_mint: InterfaceAccount<'info, Mint>,
}

#[derive(Accounts)]
pub struct AcceptAdmin<'info> {
    pub pending_admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = pending_admin @ QuorumError::NotAdmin)]
    pub config: Account<'info, Config>,
}

#[derive(Accounts)]
#[instruction(args: ModelArgs)]
pub struct CreateModel<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ QuorumError::NotAdmin)]
    pub config: Box<Account<'info, Config>>,
    #[account(init, payer = admin, space = args.space(), seeds = [MODEL_SEED, &args.id.to_le_bytes()], bump)]
    pub model: Box<Account<'info, Model>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AdminModel<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ QuorumError::NotAdmin)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [MODEL_SEED, &model.id.to_le_bytes()], bump = model.bump)]
    pub model: Box<Account<'info, Model>>,
}

#[derive(Accounts)]
pub struct RegisterNode<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [MODEL_SEED, &model.id.to_le_bytes()], bump = model.bump)]
    pub model: Box<Account<'info, Model>>,
    #[account(init, payer = authority, space = 8 + NODE_FIXED + model.front.len(), seeds = [NODE_SEED, model.key().as_ref(), authority.key().as_ref()], bump)]
    pub node: Box<Account<'info, Node>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateNode<'info> {
    pub authority: Signer<'info>,
    #[account(mut, seeds = [NODE_SEED, node.model.as_ref(), authority.key().as_ref()], bump = node.bump, has_one = authority @ QuorumError::NotNodeOwner)]
    pub node: Box<Account<'info, Node>>,
}

#[derive(Accounts)]
pub struct SetSeats<'info> {
    pub authority: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [MODEL_SEED, &model.id.to_le_bytes()], bump = model.bump)]
    pub model: Box<Account<'info, Model>>,
    #[account(mut, seeds = [NODE_SEED, model.key().as_ref(), authority.key().as_ref()], bump = node.bump, has_one = authority @ QuorumError::NotNodeOwner, has_one = model)]
    pub node: Box<Account<'info, Node>>,
    pub holder_tokens: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
}

#[derive(Accounts)]
#[instruction(id: u64)]
pub struct OpenTab<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, constraint = config.settle_mint == mint.key() @ QuorumError::WrongMint)]
    pub config: Box<Account<'info, Config>>,
    #[account(init, payer = payer, space = 8 + Tab::INIT_SPACE, seeds = [TAB_SEED, payer.key().as_ref(), &id.to_le_bytes()], bump)]
    pub tab: Box<Account<'info, Tab>>,
    #[account(mint::token_program = token_program)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, token::mint = mint, token::authority = payer, token::token_program = token_program)]
    pub payer_tokens: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(init, payer = payer, associated_token::mint = mint, associated_token::authority = tab, associated_token::token_program = token_program)]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct TopUp<'info> {
    pub payer: Signer<'info>,
    #[account(mut, seeds = [TAB_SEED, payer.key().as_ref(), &tab.id.to_le_bytes()], bump = tab.bump, has_one = payer @ QuorumError::NotPayer, has_one = mint)]
    pub tab: Box<Account<'info, Tab>>,
    #[account(mint::token_program = token_program)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, token::mint = mint, token::authority = payer, token::token_program = token_program)]
    pub payer_tokens: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, associated_token::mint = mint, associated_token::authority = tab, associated_token::token_program = token_program)]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
pub struct Redeem<'info> {
    #[account(mut)]
    pub caller: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [MODEL_SEED, &model.id.to_le_bytes()], bump = model.bump)]
    pub model: Box<Account<'info, Model>>,
    #[account(mut, seeds = [NODE_SEED, model.key().as_ref(), node.authority.as_ref()], bump = node.bump, has_one = model)]
    pub node: Box<Account<'info, Node>>,
    #[account(mut, seeds = [TAB_SEED, tab.payer.as_ref(), &tab.id.to_le_bytes()], bump = tab.bump, has_one = mint)]
    pub tab: Box<Account<'info, Tab>>,
    /// One slip per tab, node and session key: a tab address reopened later under a new session key starts fresh,
    /// and the old key's vouchers can never be paid twice.
    #[account(init_if_needed, payer = caller, space = 8 + Slip::INIT_SPACE, seeds = [SLIP_SEED, tab.key().as_ref(), node.key().as_ref(), tab.session_key.as_ref()], bump)]
    pub slip: Box<Account<'info, Slip>>,
    #[account(mint::token_program = token_program)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, associated_token::mint = mint, associated_token::authority = tab, associated_token::token_program = token_program)]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    /// CHECK: the node's wallet, which owns the payout account
    #[account(address = node.authority)]
    pub node_authority: UncheckedAccount<'info>,
    #[account(init_if_needed, payer = caller, associated_token::mint = mint, associated_token::authority = node_authority, associated_token::token_program = token_program)]
    pub payout: Box<InterfaceAccount<'info, TokenAccount>>,
    pub holder_tokens: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
    /// CHECK: the instructions sysvar, read for the ed25519 check
    #[account(address = voucher::INSTRUCTIONS_SYSVAR_ID)]
    pub instructions: UncheckedAccount<'info>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct PayerTab<'info> {
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [TAB_SEED, payer.key().as_ref(), &tab.id.to_le_bytes()], bump = tab.bump, has_one = payer @ QuorumError::NotPayer)]
    pub tab: Box<Account<'info, Tab>>,
}

#[derive(Accounts)]
pub struct CloseTab<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, close = payer, seeds = [TAB_SEED, payer.key().as_ref(), &tab.id.to_le_bytes()], bump = tab.bump, has_one = payer @ QuorumError::NotPayer, has_one = mint)]
    pub tab: Box<Account<'info, Tab>>,
    #[account(mint::token_program = token_program)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, associated_token::mint = mint, associated_token::authority = tab, associated_token::token_program = token_program)]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(init_if_needed, payer = payer, associated_token::mint = mint, associated_token::authority = payer, associated_token::token_program = token_program)]
    pub payer_tokens: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CloseSlip<'info> {
    #[account(mut)]
    pub closer: Signer<'info>,
    #[account(seeds = [NODE_SEED, node.model.as_ref(), node.authority.as_ref()], bump = node.bump)]
    pub node: Box<Account<'info, Node>>,
    #[account(mut, close = node_authority, seeds = [SLIP_SEED, slip.tab.as_ref(), node.key().as_ref(), slip.session_key.as_ref()], bump = slip.bump, has_one = node, has_one = tab)]
    pub slip: Box<Account<'info, Slip>>,
    /// CHECK: the slip's tab, which must already be closed
    pub tab: UncheckedAccount<'info>,
    /// CHECK: the node's wallet, which gets the rent back
    #[account(mut, address = node.authority)]
    pub node_authority: UncheckedAccount<'info>,
}

#[event]
pub struct ParamsChanged {
    pub args: ParamsArgs,
}

#[event]
pub struct SeatMintSet {
    pub seat_mint: Pubkey,
}

#[event]
pub struct ModelCreated {
    pub model: Pubkey,
    pub id: u16,
    pub seats: u32,
    pub weights_root: [u8; 32],
}

#[event]
pub struct FrontSet {
    pub model: Pubkey,
    pub front_count: u32,
}

#[event]
pub struct NodeRegistered {
    pub node: Pubkey,
    pub authority: Pubkey,
    pub model: Pubkey,
    pub node_key: Pubkey,
    pub endpoint: String,
    pub region: u8,
}

#[event]
pub struct NodeUpdated {
    pub node: Pubkey,
    pub node_key: Pubkey,
    pub endpoint: String,
    pub region: u8,
    pub active: bool,
}

#[event]
pub struct SeatsSet {
    pub node: Pubkey,
    pub seat_count: u32,
    pub front_count: u32,
    pub held: u64,
}

#[event]
pub struct TabOpened {
    pub tab: Pubkey,
    pub payer: Pubkey,
    pub session_key: Pubkey,
    pub deposit: u64,
}

#[event]
pub struct TabToppedUp {
    pub tab: Pubkey,
    pub amount: u64,
    pub deposit: u64,
}

#[event]
pub struct Redeemed {
    pub tab: Pubkey,
    pub node: Pubkey,
    pub cumulative: u64,
    pub paid: u64,
    pub redeemed: u64,
    pub usage_hash: [u8; 32],
}

#[event]
pub struct TabCloseRequested {
    pub tab: Pubkey,
    pub closing_at: i64,
}

#[event]
pub struct TabClosed {
    pub tab: Pubkey,
    pub payer: Pubkey,
    pub deposit: u64,
    pub paid: u64,
    pub refund: u64,
}

#[error_code]
pub enum QuorumError {
    #[msg("only the program's upgrade authority can initialize")]
    NotUpgradeAuthority,
    #[msg("only the admin can do this")]
    NotAdmin,
    #[msg("parameter out of bounds")]
    BadParams,
    #[msg("the seat mint is already set")]
    SeatMintSet,
    #[msg("model shape is invalid")]
    BadModel,
    #[msg("model is not taking new nodes")]
    ModelInactive,
    #[msg("endpoint must be an http(s) URL of at most 120 printable characters")]
    BadEndpoint,
    #[msg("only the node's wallet or node key can do this")]
    NotNodeOwner,
    #[msg("only the tab's user can do this")]
    NotPayer,
    #[msg("amount must be more than zero")]
    ZeroAmount,
    #[msg("too early")]
    TooEarly,
    #[msg("deposit is below the minimum")]
    DepositTooSmall,
    #[msg("wrong mint")]
    WrongMint,
    #[msg("tab is closing")]
    TabClosing,
    #[msg("no signed voucher for this tab, node, total and usage in this transaction")]
    BadVoucher,
    #[msg("nothing new to redeem")]
    NothingToRedeem,
    #[msg("arithmetic overflow")]
    Overflow,
    #[msg("seat bitmap slice is out of range")]
    BadBitmap,
    #[msg("pass the node wallet's token account for the network token")]
    HoldingRequired,
    #[msg("the node wallet does not hold enough tokens for its seats")]
    NotEnoughForSeats,
    #[msg("the node wallet does not hold enough tokens for a front-bench seat")]
    NotEnoughForFrontBench,
    #[msg("the slip's tab is still open")]
    TabStillOpen,
}
