//! The Quorum program on LiteSVM with the real SPL Token and Associated Token programs.
//! Build first: `anchor build --arch v2`.

use std::path::PathBuf;

use anchor_lang::prelude::{Clock, Pubkey};
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::{AccountDeserialize, InstructionData, ToAccountMetas};
use litesvm::LiteSVM;
use quorum::{Config, Model, ModelArgs, Node, ParamsArgs, Slip, Tab, UpdateNodeArgs};
use solana_account::Account;
use solana_keypair::Keypair;
use solana_message::{Message, VersionedMessage};
use solana_signer::Signer;
use solana_transaction::versioned::VersionedTransaction;

const SPL: Pubkey = anchor_lang::pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const TOKEN_2022: Pubkey = anchor_lang::pubkey!("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
const ATA: Pubkey = anchor_lang::pubkey!("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const SYSTEM: Pubkey = anchor_lang::pubkey!("11111111111111111111111111111111");
const UPGRADEABLE: Pubkey = anchor_lang::pubkey!("BPFLoaderUpgradeab1e11111111111111111111111");
const SYSVAR_IX: Pubkey = anchor_lang::pubkey!("Sysvar1nstructions1111111111111111111111111");

const USD: u64 = 1_000_000;
const TOKEN: u64 = 1_000_000;
const HOUR: i64 = 3_600;
const SEAT_UNIT: u64 = 1_000 * TOKEN;
const FRONT_MIN: u64 = 1_000_000 * TOKEN;

fn pda(seeds: &[&[u8]]) -> Pubkey {
    Pubkey::find_program_address(seeds, &quorum::ID).0
}
fn programdata() -> Pubkey {
    Pubkey::find_program_address(&[quorum::ID.as_ref()], &UPGRADEABLE).0
}
fn ata(owner: &Pubkey, mint: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[owner.as_ref(), SPL.as_ref(), mint.as_ref()], &ATA).0
}
fn config_pda() -> Pubkey {
    pda(&[quorum::CONFIG_SEED])
}
fn model_pda(id: u16) -> Pubkey {
    pda(&[quorum::MODEL_SEED, &id.to_le_bytes()])
}
fn node_pda(model: &Pubkey, authority: &Pubkey) -> Pubkey {
    pda(&[quorum::NODE_SEED, model.as_ref(), authority.as_ref()])
}
fn tab_pda(payer: &Pubkey, id: u64) -> Pubkey {
    pda(&[quorum::TAB_SEED, payer.as_ref(), &id.to_le_bytes()])
}
fn slip_pda(tab: &Pubkey, node: &Pubkey, session: &Pubkey) -> Pubkey {
    pda(&[quorum::SLIP_SEED, tab.as_ref(), node.as_ref(), session.as_ref()])
}
fn ata_in(owner: &Pubkey, mint: &Pubkey, program: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[owner.as_ref(), program.as_ref(), mint.as_ref()], &ATA).0
}
fn token_account_data(mint: &Pubkey, owner: &Pubkey, amount: u64) -> Vec<u8> {
    let mut d = vec![0u8; 165];
    d[0..32].copy_from_slice(mint.as_ref());
    d[32..64].copy_from_slice(owner.as_ref());
    d[64..72].copy_from_slice(&amount.to_le_bytes());
    d[108] = 1;
    d
}
fn mint_data(decimals: u8) -> Vec<u8> {
    let mut d = vec![0u8; 82];
    d[36..44].copy_from_slice(&u64::MAX.to_le_bytes());
    d[44] = decimals;
    d[45] = 1;
    d
}
fn params() -> ParamsArgs {
    ParamsArgs {
        close_grace_secs: HOUR,
        min_deposit: USD / 10,
        seat_unit: SEAT_UNIT,
        front_min: FRONT_MIN,
        price_per_m_calls: 2_000,
        tier1_min: FRONT_MIN,
        tier1_bp: 2_000,
        tier2_min: 10 * FRONT_MIN,
        tier2_bp: 3_500,
    }
}
fn name(s: &str) -> [u8; 32] {
    let mut n = [0u8; 32];
    n[..s.len()].copy_from_slice(s.as_bytes());
    n
}
/// The rehearsal model: 6 layers, the first dense, 16 experts per layer, top-2. 80 seats.
fn toy(id: u16) -> ModelArgs {
    ModelArgs { id, name: name("toy-moe-80"), weights_root: [7u8; 32], layers: 6, dense_layers: 1, experts: 16, top_k: 2, hidden: 64, expert_bytes: 49_152 }
}
fn bits(seats: &[usize], len: usize) -> Vec<u8> {
    let mut b = vec![0u8; len];
    for &s in seats {
        b[s / 8] |= 1 << (s % 8);
    }
    b
}

fn fails_with(r: Result<Vec<String>, String>, code: &str) {
    match r {
        Ok(_) => panic!("expected {code}, but it went through"),
        Err(e) => assert!(e.contains(code), "expected {code}, got:\n{e}"),
    }
}

struct Env {
    svm: LiteSVM,
    admin: Keypair,
    usdc: Pubkey,
    seat_mint: Pubkey,
    sessions: std::collections::HashMap<Pubkey, Pubkey>,
}

struct NodeHand {
    wallet: Keypair,
    key: Keypair,
    pda: Pubkey,
    model: Pubkey,
}

struct User {
    wallet: Keypair,
    session: Keypair,
    tokens: Pubkey,
}

impl Env {
    fn new() -> Self {
        let mut svm = LiteSVM::new();
        let so = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../target/deploy/quorum.so");
        svm.add_program(quorum::ID, &std::fs::read(so).expect("anchor build --arch v2 first")).unwrap();
        let admin = Keypair::new();
        svm.airdrop(&admin.pubkey(), 100_000_000_000).unwrap();
        let mut acc = svm.get_account(&programdata()).unwrap();
        acc.data[12] = 1;
        acc.data[13..45].copy_from_slice(admin.pubkey().as_ref());
        svm.set_account(programdata(), acc).unwrap();
        let usdc = Pubkey::new_unique();
        let seat_mint = Pubkey::new_unique();
        let mut e = Env { svm, admin, usdc, seat_mint, sessions: Default::default() };
        e.put(usdc, mint_data(6), SPL);
        e.put(seat_mint, mint_data(6), SPL);
        e
    }
    fn put(&mut self, addr: Pubkey, data: Vec<u8>, owner: Pubkey) {
        let lamports = self.svm.minimum_balance_for_rent_exemption(data.len());
        self.svm.set_account(addr, Account { lamports, data, owner, executable: false, rent_epoch: u64::MAX }).unwrap();
    }
    fn token(&mut self, owner: &Pubkey, mint: &Pubkey, amount: u64) -> Pubkey {
        let a = ata(owner, mint);
        if !self.exists(&a) {
            let ix = Instruction {
                program_id: ATA,
                accounts: vec![
                    AccountMeta::new(self.admin.pubkey(), true),
                    AccountMeta::new(a, false),
                    AccountMeta::new_readonly(*owner, false),
                    AccountMeta::new_readonly(*mint, false),
                    AccountMeta::new_readonly(SYSTEM, false),
                    AccountMeta::new_readonly(SPL, false),
                ],
                data: vec![1],
            };
            let admin = self.admin.insecure_clone();
            self.send(vec![ix], &[&admin]).unwrap();
        }
        let mut acc = self.svm.get_account(&a).unwrap();
        acc.data[64..72].copy_from_slice(&amount.to_le_bytes());
        self.svm.set_account(a, acc).unwrap();
        a
    }
    fn amount(&self, a: &Pubkey) -> u64 {
        match self.svm.get_account(a) {
            Some(acc) if acc.data.len() >= 72 => u64::from_le_bytes(acc.data[64..72].try_into().unwrap()),
            _ => 0,
        }
    }
    fn exists(&self, a: &Pubkey) -> bool {
        self.svm.get_account(a).map(|x| !x.data.is_empty()).unwrap_or(false)
    }
    fn lamports(&self, a: &Pubkey) -> u64 {
        self.svm.get_account(a).map(|x| x.lamports).unwrap_or(0)
    }
    fn wallet(&mut self) -> Keypair {
        let k = Keypair::new();
        self.svm.airdrop(&k.pubkey(), 10_000_000_000).unwrap();
        k
    }
    fn send(&mut self, ixs: Vec<Instruction>, signers: &[&Keypair]) -> Result<Vec<String>, String> {
        self.svm.expire_blockhash();
        let msg = Message::new_with_blockhash(&ixs, Some(&signers[0].pubkey()), &self.svm.latest_blockhash());
        let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), signers).map_err(|e| e.to_string())?;
        match self.svm.send_transaction(tx) {
            Ok(meta) => Ok(meta.logs),
            Err(f) => Err(format!("{:?}\n{}", f.err, f.meta.logs.join("\n"))),
        }
    }
    fn advance(&mut self, secs: i64) {
        let mut c = self.svm.get_sysvar::<Clock>();
        c.unix_timestamp += secs;
        c.slot += 1;
        self.svm.set_sysvar(&c);
    }
    fn read<T: AccountDeserialize>(&self, a: &Pubkey) -> T {
        let acc = self.svm.get_account(a).unwrap();
        T::try_deserialize(&mut acc.data.as_slice()).unwrap()
    }
    fn admin_send(&mut self, ix: Instruction) -> Result<Vec<String>, String> {
        let admin = self.admin.insecure_clone();
        self.send(vec![ix], &[&admin])
    }

    fn init(&mut self) {
        let ix = Instruction {
            program_id: quorum::ID,
            accounts: quorum::accounts::Initialize {
                admin: self.admin.pubkey(),
                program: quorum::ID,
                program_data: programdata(),
                config: config_pda(),
                settle_mint: self.usdc,
                system_program: SYSTEM,
            }
            .to_account_metas(None),
            data: quorum::instruction::Initialize { args: params() }.data(),
        };
        self.admin_send(ix).unwrap();
    }

    fn create_model_ix(&self, admin: &Pubkey, args: ModelArgs) -> Instruction {
        Instruction {
            program_id: quorum::ID,
            accounts: quorum::accounts::CreateModel { admin: *admin, config: config_pda(), model: model_pda(args.id), system_program: SYSTEM }.to_account_metas(None),
            data: quorum::instruction::CreateModel { args }.data(),
        }
    }
    fn create_model(&mut self, args: ModelArgs) -> Pubkey {
        let ix = self.create_model_ix(&self.admin.pubkey(), args);
        self.admin_send(ix).unwrap();
        model_pda(args.id)
    }
    fn set_front_ix(&self, admin: &Pubkey, model: &Pubkey, offset: u32, bits: Vec<u8>) -> Instruction {
        Instruction {
            program_id: quorum::ID,
            accounts: quorum::accounts::AdminModel { admin: *admin, config: config_pda(), model: *model }.to_account_metas(None),
            data: quorum::instruction::SetFront { offset, bits }.data(),
        }
    }
    fn set_seat_mint(&mut self) -> Result<Vec<String>, String> {
        let ix = Instruction {
            program_id: quorum::ID,
            accounts: quorum::accounts::SetSeatMint { admin: self.admin.pubkey(), config: config_pda(), seat_mint: self.seat_mint }.to_account_metas(None),
            data: quorum::instruction::SetSeatMint {}.data(),
        };
        self.admin_send(ix)
    }

    fn register(&mut self, model: &Pubkey, endpoint: &str) -> NodeHand {
        let wallet = self.wallet();
        let key = Keypair::new();
        let p = node_pda(model, &wallet.pubkey());
        let ix = Instruction {
            program_id: quorum::ID,
            accounts: quorum::accounts::RegisterNode { authority: wallet.pubkey(), config: config_pda(), model: *model, node: p, system_program: SYSTEM }.to_account_metas(None),
            data: quorum::instruction::RegisterNode { node_key: key.pubkey(), endpoint: endpoint.to_string(), region: 1 }.data(),
        };
        self.send(vec![ix], &[&wallet]).unwrap();
        NodeHand { wallet, key, pda: p, model: *model }
    }
    fn seat_program(&self) -> Pubkey {
        self.svm.get_account(&self.seat_mint).map(|a| a.owner).unwrap_or(SPL)
    }
    fn holder(&self, n: &NodeHand) -> Option<Pubkey> {
        let a = ata_in(&n.wallet.pubkey(), &self.seat_mint, &self.seat_program());
        if self.exists(&a) {
            Some(a)
        } else {
            None
        }
    }
    fn hold(&mut self, n: &NodeHand, amount: u64) {
        let (m, program) = (self.seat_mint, self.seat_program());
        if program == SPL {
            self.token(&n.wallet.pubkey(), &m, amount);
        } else {
            let a = ata_in(&n.wallet.pubkey(), &m, &program);
            self.put(a, token_account_data(&m, &n.wallet.pubkey(), amount), program);
        }
    }
    fn seats_ix(&self, n: &NodeHand, holder: Option<Pubkey>, offset: u32, bits: Vec<u8>) -> Instruction {
        Instruction {
            program_id: quorum::ID,
            accounts: quorum::accounts::SetSeats { authority: n.wallet.pubkey(), config: config_pda(), model: n.model, node: n.pda, holder_tokens: holder }.to_account_metas(None),
            data: quorum::instruction::SetSeats { offset, bits }.data(),
        }
    }
    fn seats(&mut self, n: &NodeHand, offset: u32, bits: Vec<u8>) -> Result<Vec<String>, String> {
        let ix = self.seats_ix(n, self.holder(n), offset, bits);
        let w = n.wallet.insecure_clone();
        self.send(vec![ix], &[&w])
    }

    fn user(&mut self, usdc: u64) -> User {
        let wallet = self.wallet();
        let mint = self.usdc;
        let tokens = self.token(&wallet.pubkey(), &mint, usdc);
        User { wallet, session: Keypair::new(), tokens }
    }
    fn open(&mut self, u: &User, id: u64, deposit: u64) -> Result<Pubkey, String> {
        let tab = tab_pda(&u.wallet.pubkey(), id);
        let ix = Instruction {
            program_id: quorum::ID,
            accounts: quorum::accounts::OpenTab {
                payer: u.wallet.pubkey(),
                config: config_pda(),
                tab,
                mint: self.usdc,
                payer_tokens: u.tokens,
                vault: ata(&tab, &self.usdc),
                token_program: SPL,
                associated_token_program: ATA,
                system_program: SYSTEM,
            }
            .to_account_metas(None),
            data: quorum::instruction::OpenTab { id, deposit, session_key: u.session.pubkey() }.data(),
        };
        let w = u.wallet.insecure_clone();
        self.send(vec![ix], &[&w])?;
        self.sessions.insert(tab, u.session.pubkey());
        Ok(tab)
    }
    fn slip_of(&self, tab: &Pubkey, node: &Pubkey) -> Pubkey {
        slip_pda(tab, node, &self.sessions[tab])
    }
    fn top_up(&mut self, u: &User, tab: &Pubkey, amount: u64) -> Result<Vec<String>, String> {
        let ix = Instruction {
            program_id: quorum::ID,
            accounts: quorum::accounts::TopUp { payer: u.wallet.pubkey(), tab: *tab, mint: self.usdc, payer_tokens: u.tokens, vault: ata(tab, &self.usdc), token_program: SPL }.to_account_metas(None),
            data: quorum::instruction::TopUp { amount }.data(),
        };
        let w = u.wallet.insecure_clone();
        self.send(vec![ix], &[&w])
    }

    fn voucher(&self, signer: &Keypair, tab: &Pubkey, node: &Pubkey, cumulative: u64, usage: [u8; 32]) -> Instruction {
        let msg = quorum::voucher::voucher_message(tab, node, cumulative, &usage);
        let sig: [u8; 64] = signer.sign_message(&msg).into();
        solana_ed25519_program::new_ed25519_instruction_with_signature(&msg, &sig, &signer.pubkey().to_bytes())
    }
    fn redeem_ix(&self, caller: &Pubkey, n: &NodeHand, tab: &Pubkey, cumulative: u64, usage: [u8; 32]) -> Instruction {
        Instruction {
            program_id: quorum::ID,
            accounts: quorum::accounts::Redeem {
                caller: *caller,
                config: config_pda(),
                model: n.model,
                node: n.pda,
                tab: *tab,
                slip: self.slip_of(tab, &n.pda),
                mint: self.usdc,
                vault: ata(tab, &self.usdc),
                node_authority: n.wallet.pubkey(),
                payout: ata(&n.wallet.pubkey(), &self.usdc),
                holder_tokens: self.holder(n),
                instructions: SYSVAR_IX,
                token_program: SPL,
                associated_token_program: ATA,
                system_program: SYSTEM,
            }
            .to_account_metas(None),
            data: quorum::instruction::Redeem { cumulative, usage_hash: usage }.data(),
        }
    }
    fn redeem(&mut self, n: &NodeHand, u: &User, tab: &Pubkey, cumulative: u64) -> Result<Vec<String>, String> {
        let usage = [cumulative as u8; 32];
        let v = self.voucher(&u.session, tab, &n.pda, cumulative, usage);
        let r = self.redeem_ix(&n.key.pubkey(), n, tab, cumulative, usage);
        let key = n.key.insecure_clone();
        self.svm.airdrop(&key.pubkey(), 1_000_000_000).unwrap();
        self.send(vec![v, r], &[&key])
    }
    fn request_close(&mut self, u: &User, tab: &Pubkey) -> Result<Vec<String>, String> {
        let ix = Instruction {
            program_id: quorum::ID,
            accounts: quorum::accounts::PayerTab { payer: u.wallet.pubkey(), config: config_pda(), tab: *tab }.to_account_metas(None),
            data: quorum::instruction::RequestClose {}.data(),
        };
        let w = u.wallet.insecure_clone();
        self.send(vec![ix], &[&w])
    }
    fn close_tab(&mut self, u: &User, tab: &Pubkey) -> Result<Vec<String>, String> {
        let ix = Instruction {
            program_id: quorum::ID,
            accounts: quorum::accounts::CloseTab {
                payer: u.wallet.pubkey(),
                tab: *tab,
                mint: self.usdc,
                vault: ata(tab, &self.usdc),
                payer_tokens: u.tokens,
                token_program: SPL,
                associated_token_program: ATA,
                system_program: SYSTEM,
            }
            .to_account_metas(None),
            data: quorum::instruction::CloseTab {}.data(),
        };
        let w = u.wallet.insecure_clone();
        self.send(vec![ix], &[&w])
    }
    fn close_slip(&mut self, closer: &Keypair, n: &NodeHand, tab: &Pubkey) -> Result<Vec<String>, String> {
        let ix = Instruction {
            program_id: quorum::ID,
            accounts: quorum::accounts::CloseSlip { closer: closer.pubkey(), node: n.pda, slip: self.slip_of(tab, &n.pda), tab: *tab, node_authority: n.wallet.pubkey() }.to_account_metas(None),
            data: quorum::instruction::CloseSlip {}.data(),
        };
        self.send(vec![ix], &[closer])
    }
}

/// A chamber with the toy model, seat 0..4 of layer 1 on the front bench, and a user with 100 USDC.
fn chamber() -> (Env, Pubkey, User) {
    let mut e = Env::new();
    e.init();
    let m = e.create_model(toy(1));
    let admin = e.admin.pubkey();
    let ix = e.set_front_ix(&admin, &m, 0, vec![0b0000_1111]);
    e.admin_send(ix).unwrap();
    let u = e.user(100 * USD);
    (e, m, u)
}

#[test]
fn only_the_upgrade_authority_can_initialize() {
    let mut e = Env::new();
    let stranger = e.wallet();
    let ix = Instruction {
        program_id: quorum::ID,
        accounts: quorum::accounts::Initialize { admin: stranger.pubkey(), program: quorum::ID, program_data: programdata(), config: config_pda(), settle_mint: e.usdc, system_program: SYSTEM }
            .to_account_metas(None),
        data: quorum::instruction::Initialize { args: params() }.data(),
    };
    fails_with(e.send(vec![ix], &[&stranger]), "NotUpgradeAuthority");
    e.init();
    let c: Config = e.read(&config_pda());
    assert_eq!(c.admin, e.admin.pubkey());
    assert_eq!(c.settle_mint, e.usdc);
    assert_eq!(c.seat_mint, Pubkey::default());
    assert_eq!(c.seat_unit, SEAT_UNIT);
    assert_eq!(c.front_min, FRONT_MIN);
    assert_eq!((c.tier1_bp, c.tier2_bp), (2_000, 3_500));
}

#[test]
fn admin_params_stay_inside_their_bounds_and_the_seat_mint_is_set_once() {
    let mut e = Env::new();
    e.init();
    let set = |admin: Pubkey, args: ParamsArgs| Instruction {
        program_id: quorum::ID,
        accounts: quorum::accounts::AdminOnly { admin, config: config_pda() }.to_account_metas(None),
        data: quorum::instruction::SetParams { args }.data(),
    };
    let admin = e.admin.pubkey();
    let bad = [
        ParamsArgs { close_grace_secs: 60, ..params() },
        ParamsArgs { front_min: SEAT_UNIT - 1, ..params() },
        ParamsArgs { tier1_bp: 4_000, tier2_bp: 3_000, ..params() },
        ParamsArgs { tier2_bp: 5_001, ..params() },
        ParamsArgs { tier1_min: 10 * FRONT_MIN + 1, ..params() },
        ParamsArgs { seat_unit: 0, ..params() },
    ];
    for a in bad {
        fails_with(e.admin_send(set(admin, a)), "BadParams");
    }
    let stranger = e.wallet();
    fails_with(e.send(vec![set(stranger.pubkey(), params())], &[&stranger]), "NotAdmin");
    e.admin_send(set(admin, ParamsArgs { seat_unit: 500 * TOKEN, ..params() })).unwrap();
    let c: Config = e.read(&config_pda());
    assert_eq!(c.seat_unit, 500 * TOKEN);

    e.set_seat_mint().unwrap();
    let c: Config = e.read(&config_pda());
    assert_eq!(c.seat_mint, e.seat_mint);
    fails_with(e.set_seat_mint(), "SeatMintSet");

    let next = e.wallet();
    let propose = Instruction {
        program_id: quorum::ID,
        accounts: quorum::accounts::AdminOnly { admin, config: config_pda() }.to_account_metas(None),
        data: quorum::instruction::ProposeAdmin { next: next.pubkey() }.data(),
    };
    e.admin_send(propose).unwrap();
    let accept = Instruction {
        program_id: quorum::ID,
        accounts: quorum::accounts::AcceptAdmin { pending_admin: next.pubkey(), config: config_pda() }.to_account_metas(None),
        data: quorum::instruction::AcceptAdmin {}.data(),
    };
    e.send(vec![accept], &[&next]).unwrap();
    let c: Config = e.read(&config_pda());
    assert_eq!(c.admin, next.pubkey());
    assert_eq!(c.pending_admin, Pubkey::default());
}

#[test]
fn a_model_lists_its_shape_and_the_front_bench() {
    let mut e = Env::new();
    e.init();
    let admin = e.admin.pubkey();
    let shapes = [
        ModelArgs { dense_layers: 6, ..toy(9) },
        ModelArgs { top_k: 17, ..toy(9) },
        ModelArgs { experts: 0, ..toy(9) },
        ModelArgs { layers: 400, experts: 256, ..toy(9) },
    ];
    for s in shapes {
        let ix = e.create_model_ix(&admin, s);
        fails_with(e.admin_send(ix), "BadModel");
    }
    let stranger = e.wallet();
    let ix = e.create_model_ix(&stranger.pubkey(), toy(1));
    fails_with(e.send(vec![ix], &[&stranger]), "NotAdmin");

    let m = e.create_model(toy(1));
    let model: Model = e.read(&m);
    assert_eq!(model.seat_count(), 80);
    assert_eq!(model.front.len(), 10);
    assert_eq!(model.weights_root, [7u8; 32]);
    assert!(model.active);

    let ix = e.set_front_ix(&admin, &m, 9, vec![0xff]);
    e.admin_send(ix).unwrap();
    let model: Model = e.read(&m);
    assert_eq!(model.front_count, 8);
    let ix = e.set_front_ix(&admin, &m, 9, vec![0xff, 0xff]);
    fails_with(e.admin_send(ix), "BadBitmap");
    let ix = e.set_front_ix(&stranger.pubkey(), &m, 0, vec![1]);
    fails_with(e.send(vec![ix], &[&stranger]), "NotAdmin");

    let odd = e.create_model(ModelArgs { experts: 13, ..toy(2) });
    let ix = e.set_front_ix(&admin, &odd, 8, vec![0xff]);
    e.admin_send(ix).unwrap();
    let model: Model = e.read(&odd);
    assert_eq!(model.seat_count(), 65);
    assert_eq!(model.front[8], 0b0000_0001, "bits past the last seat stay zero");
    assert_eq!(model.front_count, 1);

    let glm = e.create_model(ModelArgs { id: 3, name: name("glm-5.2"), layers: 78, dense_layers: 3, experts: 256, top_k: 8, hidden: 6144, expert_bytes: 20_185_088, ..toy(3) });
    let model: Model = e.read(&glm);
    assert_eq!(model.seat_count(), 19_200);
    assert_eq!(model.front.len(), 2_400);
    let c: Config = e.read(&config_pda());
    assert_eq!(c.models, 3);
}

#[test]
fn before_the_token_exists_anyone_can_take_seats_and_edit_only_their_own_node() {
    let (mut e, m, _) = chamber();
    let n = e.register(&m, "https://seat.example.org");
    let node: Node = e.read(&n.pda);
    assert_eq!(node.authority, n.wallet.pubkey());
    assert_eq!(node.node_key, n.key.pubkey());
    assert_eq!(node.seats.len(), 10);
    assert_eq!(node.seat_count, 0);

    e.seats(&n, 0, vec![0xff, 0x01]).unwrap();
    let node: Node = e.read(&n.pda);
    assert_eq!(node.seat_count, 9);
    assert_eq!(node.front_count, 4);
    let model: Model = e.read(&m);
    assert_eq!(model.seats, 9);
    assert_eq!(model.nodes, 1);

    let other = e.register(&m, "https://other.example.org");
    e.seats(&other, 0, vec![0x03]).unwrap();
    let model: Model = e.read(&m);
    assert_eq!(model.seats, 11, "two nodes may hold the same expert: the router splits the work");

    e.seats(&n, 0, vec![0x00, 0x00]).unwrap();
    let model: Model = e.read(&m);
    assert_eq!(model.seats, 2);

    let upd = |authority: Pubkey, node: Pubkey, args: UpdateNodeArgs| Instruction {
        program_id: quorum::ID,
        accounts: quorum::accounts::UpdateNode { authority, node }.to_account_metas(None),
        data: quorum::instruction::UpdateNode { args }.data(),
    };
    let args = UpdateNodeArgs { node_key: None, endpoint: Some("https://seat.example.org/v2".into()), region: Some(3), active: None };
    let w = n.wallet.insecure_clone();
    e.send(vec![upd(w.pubkey(), n.pda, args.clone())], &[&w]).unwrap();
    let node: Node = e.read(&n.pda);
    assert_eq!(node.endpoint, "https://seat.example.org/v2");
    assert_eq!(node.region, 3);
    let ow = other.wallet.insecure_clone();
    assert!(e.send(vec![upd(ow.pubkey(), n.pda, args)], &[&ow]).is_err());
    let bad = UpdateNodeArgs { node_key: None, endpoint: Some("ftp://x".into()), region: None, active: None };
    fails_with(e.send(vec![upd(w.pubkey(), n.pda, bad)], &[&w]), "BadEndpoint");
    let long = UpdateNodeArgs { node_key: None, endpoint: Some(format!("https://{}", "a".repeat(120))), region: None, active: None };
    fails_with(e.send(vec![upd(w.pubkey(), n.pda, long)], &[&w]), "BadEndpoint");

    let ix = e.seats_ix(&other, None, 0, vec![0x01]);
    let ix = Instruction { accounts: quorum::accounts::SetSeats { authority: n.wallet.pubkey(), config: config_pda(), model: m, node: other.pda, holder_tokens: None }.to_account_metas(None), ..ix };
    assert!(e.send(vec![ix], &[&w]).is_err(), "nobody writes another node's seats");
}

#[test]
fn once_the_token_exists_seats_need_holdings_and_the_front_bench_needs_more() {
    let (mut e, m, _) = chamber();
    let n = e.register(&m, "https://seat.example.org");
    e.set_seat_mint().unwrap();

    fails_with(e.seats(&n, 1, vec![0xff]), "HoldingRequired");

    let stranger = e.wallet();
    let sm = e.seat_mint;
    let theirs = e.token(&stranger.pubkey(), &sm, 100 * FRONT_MIN);
    let ix = e.seats_ix(&n, Some(theirs), 1, vec![0xff]);
    let w = n.wallet.insecure_clone();
    fails_with(e.send(vec![ix], &[&w]), "HoldingRequired");

    e.hold(&n, 8 * SEAT_UNIT - 1);
    fails_with(e.seats(&n, 1, vec![0xff]), "NotEnoughForSeats");
    e.hold(&n, 8 * SEAT_UNIT);
    e.seats(&n, 1, vec![0xff]).unwrap();
    let node: Node = e.read(&n.pda);
    assert_eq!((node.seat_count, node.front_count), (8, 0));

    fails_with(e.seats(&n, 0, vec![0x01]), "NotEnoughForSeats");
    e.hold(&n, 9 * SEAT_UNIT);
    fails_with(e.seats(&n, 0, vec![0x01]), "NotEnoughForFrontBench");
    e.hold(&n, FRONT_MIN);
    e.seats(&n, 0, vec![0x01]).unwrap();
    let node: Node = e.read(&n.pda);
    assert_eq!((node.seat_count, node.front_count), (9, 1));

    e.hold(&n, 0);
    e.seats(&n, 0, vec![0x00, 0x00]).unwrap();
    let node: Node = e.read(&n.pda);
    assert_eq!(node.seat_count, 0, "a wallet that sold can always give its seats back");
}

#[test]
fn one_tab_pays_many_nodes_and_nothing_is_taken_on_the_way() {
    let (mut e, m, u) = chamber();
    let a = e.register(&m, "https://a.example.org");
    let b = e.register(&m, "https://b.example.org");
    e.seats(&a, 0, bits(&[4, 5, 6], 1)).unwrap();
    e.seats(&b, 2, bits(&[0, 1], 1)).unwrap();
    let tab = e.open(&u, 7, 10 * USD).unwrap();
    assert_eq!(e.amount(&u.tokens), 90 * USD);
    assert_eq!(e.amount(&ata(&tab, &e.usdc)), 10 * USD);

    e.redeem(&a, &u, &tab, 1_250_000).unwrap();
    e.redeem(&b, &u, &tab, 300_000).unwrap();
    e.redeem(&a, &u, &tab, 2_000_000).unwrap();
    assert_eq!(e.amount(&ata(&a.wallet.pubkey(), &e.usdc)), 2_000_000);
    assert_eq!(e.amount(&ata(&b.wallet.pubkey(), &e.usdc)), 300_000);
    assert_eq!(e.amount(&ata(&tab, &e.usdc)), 10 * USD - 2_300_000);

    let t: Tab = e.read(&tab);
    assert_eq!(t.paid, 2_300_000);
    let sa: Slip = e.read(&e.slip_of(&tab, &a.pda));
    assert_eq!(sa.redeemed, 2_000_000);
    assert_eq!(sa.usage_hash, [2_000_000u64 as u8; 32]);
    let na: Node = e.read(&a.pda);
    assert_eq!((na.settled, na.redeems), (2_000_000, 2));
    let c: Config = e.read(&config_pda());
    assert_eq!(c.settled, 2_300_000);
    assert_eq!(c.tabs, 1);
}

#[test]
fn a_voucher_is_bound_to_its_tab_its_node_and_the_session_key() {
    let (mut e, m, u) = chamber();
    let a = e.register(&m, "https://a.example.org");
    let b = e.register(&m, "https://b.example.org");
    let tab = e.open(&u, 1, 10 * USD).unwrap();
    let other_tab = e.open(&u, 2, 10 * USD).unwrap();
    let usage = [9u8; 32];
    let key = b.key.insecure_clone();
    e.svm.airdrop(&key.pubkey(), 1_000_000_000).unwrap();

    let for_a = e.voucher(&u.session, &tab, &a.pda, USD, usage);
    let r = e.redeem_ix(&key.pubkey(), &b, &tab, USD, usage);
    fails_with(e.send(vec![for_a, r], &[&key]), "BadVoucher");

    let for_other_tab = e.voucher(&u.session, &other_tab, &b.pda, USD, usage);
    let r = e.redeem_ix(&key.pubkey(), &b, &tab, USD, usage);
    fails_with(e.send(vec![for_other_tab, r], &[&key]), "BadVoucher");

    let stranger = Keypair::new();
    let forged = e.voucher(&stranger, &tab, &b.pda, USD, usage);
    let r = e.redeem_ix(&key.pubkey(), &b, &tab, USD, usage);
    fails_with(e.send(vec![forged, r], &[&key]), "BadVoucher");

    let v = e.voucher(&u.session, &tab, &b.pda, USD, usage);
    let r = e.redeem_ix(&key.pubkey(), &b, &tab, 2 * USD, usage);
    fails_with(e.send(vec![v, r], &[&key]), "BadVoucher");

    let v = e.voucher(&u.session, &tab, &b.pda, USD, usage);
    let r = e.redeem_ix(&key.pubkey(), &b, &tab, USD, [8u8; 32]);
    fails_with(e.send(vec![v, r], &[&key]), "BadVoucher");

    let r = e.redeem_ix(&key.pubkey(), &b, &tab, USD, usage);
    fails_with(e.send(vec![r], &[&key]), "BadVoucher");

    e.redeem(&b, &u, &tab, USD).unwrap();
    fails_with(e.redeem(&b, &u, &tab, USD), "NothingToRedeem");
    fails_with(e.redeem(&b, &u, &tab, USD - 1), "NothingToRedeem");
    assert_eq!(e.amount(&ata(&b.wallet.pubkey(), &e.usdc)), USD);
}

#[test]
fn anyone_can_submit_a_redeem_but_the_money_only_goes_to_the_node_wallet() {
    let (mut e, m, u) = chamber();
    let a = e.register(&m, "https://a.example.org");
    let tab = e.open(&u, 1, 10 * USD).unwrap();
    let thief = e.wallet();
    let usage = [1u8; 32];

    let v = e.voucher(&u.session, &tab, &a.pda, USD, usage);
    let mut r = e.redeem_ix(&thief.pubkey(), &a, &tab, USD, usage);
    let usdc = e.usdc;
    let theirs = e.token(&thief.pubkey(), &usdc, 0);
    r.accounts[9].pubkey = theirs;
    assert!(e.send(vec![v.clone(), r], &[&thief]).is_err());

    let mut r = e.redeem_ix(&thief.pubkey(), &a, &tab, USD, usage);
    r.accounts[8].pubkey = thief.pubkey();
    r.accounts[9].pubkey = theirs;
    assert!(e.send(vec![v.clone(), r], &[&thief]).is_err());

    let r = e.redeem_ix(&thief.pubkey(), &a, &tab, USD, usage);
    e.send(vec![v, r], &[&thief]).unwrap();
    assert_eq!(e.amount(&ata(&a.wallet.pubkey(), &e.usdc)), USD);
    assert_eq!(e.amount(&theirs), 0);
}

#[test]
fn sell_the_tokens_and_the_seats_stop_paying() {
    let (mut e, m, u) = chamber();
    let n = e.register(&m, "https://seat.example.org");
    e.set_seat_mint().unwrap();
    e.hold(&n, 10 * SEAT_UNIT);
    e.seats(&n, 1, vec![0xff, 0x03]).unwrap();
    let tab = e.open(&u, 1, 10 * USD).unwrap();

    e.redeem(&n, &u, &tab, USD).unwrap();
    e.hold(&n, 10 * SEAT_UNIT - 1);
    fails_with(e.redeem(&n, &u, &tab, 2 * USD), "NotEnoughForSeats");
    e.hold(&n, 10 * SEAT_UNIT);
    e.redeem(&n, &u, &tab, 2 * USD).unwrap();
    assert_eq!(e.amount(&ata(&n.wallet.pubkey(), &e.usdc)), 2 * USD);
}

#[test]
fn a_token_2022_network_token_seats_and_pays_like_a_classic_one() {
    let (mut e, m, u) = chamber();
    let mint = Pubkey::new_unique();
    e.put(mint, mint_data(6), TOKEN_2022);
    e.seat_mint = mint;
    e.set_seat_mint().unwrap();
    let n = e.register(&m, "https://seat.example.org");
    e.hold(&n, 3 * SEAT_UNIT);
    assert_ne!(e.holder(&n), Some(ata(&n.wallet.pubkey(), &mint)), "the holder account sits under Token-2022");
    fails_with(e.seats(&n, 0, vec![0b1111_0000]), "NotEnoughForSeats");
    e.seats(&n, 0, vec![0b0111_0000]).unwrap();
    let tab = e.open(&u, 1, 10 * USD).unwrap();
    e.redeem(&n, &u, &tab, USD).unwrap();
    e.hold(&n, 3 * SEAT_UNIT - 1);
    fails_with(e.redeem(&n, &u, &tab, 2 * USD), "NotEnoughForSeats");
    assert_eq!(e.amount(&ata(&n.wallet.pubkey(), &e.usdc)), USD);
}

#[test]
fn a_seat_moved_onto_the_front_bench_needs_the_front_bench_balance_to_keep_paying() {
    let (mut e, m, u) = chamber();
    let n = e.register(&m, "https://seat.example.org");
    e.set_seat_mint().unwrap();
    e.hold(&n, 4 * SEAT_UNIT);
    e.seats(&n, 3, bits(&[0, 1, 2, 3], 1)).unwrap();
    let tab = e.open(&u, 1, 10 * USD).unwrap();
    e.redeem(&n, &u, &tab, USD).unwrap();

    let admin = e.admin.pubkey();
    let ix = e.set_front_ix(&admin, &m, 3, vec![0x01]);
    e.admin_send(ix).unwrap();
    fails_with(e.redeem(&n, &u, &tab, 2 * USD), "NotEnoughForFrontBench");
    e.hold(&n, FRONT_MIN);
    e.redeem(&n, &u, &tab, 2 * USD).unwrap();
}

#[test]
fn a_total_above_the_vault_pays_what_is_there_and_a_top_up_pays_the_rest() {
    let (mut e, m, u) = chamber();
    let n = e.register(&m, "https://seat.example.org");
    let tab = e.open(&u, 1, USD).unwrap();
    e.redeem(&n, &u, &tab, 3 * USD).unwrap();
    assert_eq!(e.amount(&ata(&n.wallet.pubkey(), &e.usdc)), USD);
    let s: Slip = e.read(&e.slip_of(&tab, &n.pda));
    assert_eq!(s.redeemed, USD);
    fails_with(e.redeem(&n, &u, &tab, 3 * USD), "NothingToRedeem");

    e.top_up(&u, &tab, 5 * USD).unwrap();
    e.redeem(&n, &u, &tab, 3 * USD).unwrap();
    assert_eq!(e.amount(&ata(&n.wallet.pubkey(), &e.usdc)), 3 * USD);
    let t: Tab = e.read(&tab);
    assert_eq!((t.deposit, t.paid), (6 * USD, 3 * USD));
}

#[test]
fn closing_waits_out_the_grace_period_nodes_redeem_in_it_and_every_unit_is_accounted_for() {
    let (mut e, m, u) = chamber();
    let a = e.register(&m, "https://a.example.org");
    let b = e.register(&m, "https://b.example.org");
    let tab = e.open(&u, 1, 10 * USD).unwrap();
    e.top_up(&u, &tab, 2 * USD).unwrap();
    e.redeem(&a, &u, &tab, 1_500_000).unwrap();

    fails_with(e.close_tab(&u, &tab), "TooEarly");
    e.request_close(&u, &tab).unwrap();
    fails_with(e.request_close(&u, &tab), "TabClosing");
    fails_with(e.top_up(&u, &tab, USD), "TabClosing");
    fails_with(e.close_tab(&u, &tab), "TooEarly");

    e.advance(HOUR - 5);
    e.redeem(&b, &u, &tab, 2_250_000).unwrap();
    fails_with(e.close_tab(&u, &tab), "TooEarly");
    e.advance(5);
    e.close_tab(&u, &tab).unwrap();

    let paid = e.amount(&ata(&a.wallet.pubkey(), &e.usdc)) + e.amount(&ata(&b.wallet.pubkey(), &e.usdc));
    assert_eq!(paid, 3_750_000);
    assert_eq!(e.amount(&u.tokens), 100 * USD - paid, "deposit = paid + refund, to the unit");
    assert!(!e.exists(&tab));
    assert!(!e.exists(&ata(&tab, &e.usdc)));
    fails_with(e.redeem(&a, &u, &tab, 9 * USD), "AccountNotInitialized");
}

#[test]
fn a_slip_closes_only_after_its_tab_and_only_for_its_node() {
    let (mut e, m, u) = chamber();
    let n = e.register(&m, "https://seat.example.org");
    let tab = e.open(&u, 1, 10 * USD).unwrap();
    e.redeem(&n, &u, &tab, USD).unwrap();

    let w = n.wallet.insecure_clone();
    fails_with(e.close_slip(&w, &n, &tab), "TabStillOpen");
    e.request_close(&u, &tab).unwrap();
    e.advance(HOUR);
    e.close_tab(&u, &tab).unwrap();

    let stranger = e.wallet();
    fails_with(e.close_slip(&stranger, &n, &tab), "NotNodeOwner");
    let slip = e.slip_of(&tab, &n.pda);
    let rent = e.lamports(&slip);
    let before = e.lamports(&n.wallet.pubkey());
    let key = n.key.insecure_clone();
    e.close_slip(&key, &n, &tab).unwrap();
    assert!(!e.exists(&slip));
    assert_eq!(e.lamports(&n.wallet.pubkey()), before + rent);
}

#[test]
fn a_reopened_tab_address_starts_fresh_slips_and_old_vouchers_pay_nothing() {
    let (mut e, m, u) = chamber();
    let n = e.register(&m, "https://seat.example.org");
    let tab = e.open(&u, 1, 10 * USD).unwrap();
    e.redeem(&n, &u, &tab, 3 * USD).unwrap();
    let old_session = u.session.insecure_clone();
    let old_slip = e.slip_of(&tab, &n.pda);
    e.request_close(&u, &tab).unwrap();
    e.advance(HOUR);
    e.close_tab(&u, &tab).unwrap();

    let again = User { wallet: u.wallet.insecure_clone(), session: Keypair::new(), tokens: u.tokens };
    assert_eq!(e.open(&again, 1, 10 * USD).unwrap(), tab, "same payer and id give the same tab address");
    let payout = ata(&n.wallet.pubkey(), &e.usdc);
    let before = e.amount(&payout);

    let usage = [3u8; 32];
    let v = e.voucher(&old_session, &tab, &n.pda, 3 * USD, usage);
    let r = e.redeem_ix(&n.key.pubkey(), &n, &tab, 3 * USD, usage);
    let key = n.key.insecure_clone();
    fails_with(e.send(vec![v, r], &[&key]), "BadVoucher");

    e.redeem(&n, &again, &tab, USD).unwrap();
    assert_eq!(e.amount(&payout), before + USD, "the new session's first dollar pays, though the old slip already held 3");
    let fresh: Slip = e.read(&e.slip_of(&tab, &n.pda));
    assert_eq!((fresh.redeemed, fresh.session_key), (USD, again.session.pubkey()));
    let kept: Slip = e.read(&old_slip);
    assert_eq!((kept.redeemed, kept.session_key), (3 * USD, old_session.pubkey()));
}

#[test]
fn deposits_respect_the_minimum_and_the_settlement_mint() {
    let (mut e, _, u) = chamber();
    fails_with(e.open(&u, 1, USD / 10 - 1).map(|_| vec![]), "DepositTooSmall");
    e.open(&u, 1, USD / 10).unwrap();
    assert!(e.open(&u, 1, USD).is_err(), "a tab id is used once per wallet");
    let tab = tab_pda(&u.wallet.pubkey(), 1);
    fails_with(e.top_up(&u, &tab, 0), "ZeroAmount");
}

#[test]
fn a_paused_model_takes_no_new_nodes_but_its_seats_keep_paying() {
    let (mut e, m, u) = chamber();
    let n = e.register(&m, "https://seat.example.org");
    e.seats(&n, 2, vec![0x0f]).unwrap();
    let tab = e.open(&u, 1, 10 * USD).unwrap();
    let ix = Instruction {
        program_id: quorum::ID,
        accounts: quorum::accounts::AdminModel { admin: e.admin.pubkey(), config: config_pda(), model: m }.to_account_metas(None),
        data: quorum::instruction::SetModelActive { active: false }.data(),
    };
    e.admin_send(ix).unwrap();
    let late = e.wallet();
    let ix = Instruction {
        program_id: quorum::ID,
        accounts: quorum::accounts::RegisterNode { authority: late.pubkey(), config: config_pda(), model: m, node: node_pda(&m, &late.pubkey()), system_program: SYSTEM }.to_account_metas(None),
        data: quorum::instruction::RegisterNode { node_key: late.pubkey(), endpoint: "https://late.example.org".into(), region: 0 }.data(),
    };
    fails_with(e.send(vec![ix], &[&late]), "ModelInactive");
    e.redeem(&n, &u, &tab, USD).unwrap();
}
