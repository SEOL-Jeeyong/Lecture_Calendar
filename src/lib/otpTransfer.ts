import crypto from "crypto";
import { QrImportConfig, parseQrSyncText } from "./qrSync";

const ttl = 300;
const b64 = (b: Buffer) => b.toString("base64url");
const unb64 = (s: string) => Buffer.from(s, "base64url");
export class OtpTransferError extends Error { constructor(public status: number, message: string) { super(message); } }
type Entry = { value: string; exp: number };
const memory = new Map<string, Entry>();
async function redis(command: (string|number)[]) { const url=process.env.KV_REST_API_URL||process.env.UPSTASH_REDIS_REST_URL; const token=process.env.KV_REST_API_TOKEN||process.env.UPSTASH_REDIS_REST_TOKEN; if(!url||!token) return null; const r=await fetch(url,{method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify(command)}); if(!r.ok) throw new Error("redis"); return (await r.json()).result; }
function storeKey(owner: string, code: string) { return crypto.createHash("sha256").update(owner+":"+code).digest("hex"); }
function secret() { return process.env.OTP_TRANSFER_SECRET || process.env.NEXTAUTH_SECRET || "dev-only-otp-secret"; }
function encrypt(owner: string, config: QrImportConfig) { const iv=crypto.randomBytes(12); const c=crypto.createCipheriv("aes-256-gcm",crypto.createHash("sha256").update(secret()).digest(),iv); c.setAAD(Buffer.from(owner)); const data=Buffer.concat([c.update(JSON.stringify(config)),c.final()]); return [b64(iv),b64(c.getAuthTag()),b64(data)].join("."); }
function decrypt(owner: string, token: string): QrImportConfig { try { const [i,t,d]=token.split("."); const c=crypto.createDecipheriv("aes-256-gcm",crypto.createHash("sha256").update(secret()).digest(),unb64(i)); c.setAAD(Buffer.from(owner)); c.setAuthTag(unb64(t)); return JSON.parse(Buffer.concat([c.update(unb64(d)),c.final()]).toString()); } catch { throw new OtpTransferError(404,"코드가 만료되었거나 이미 사용되었습니다."); } }
export async function createOtp(ownerEmail: string, config: QrImportConfig) { const owner=ownerEmail.trim().toLowerCase(); if(!owner) throw new OtpTransferError(401,"로그인이 필요합니다."); if(!config.originAddress&&!config.tmapApiKey&&!config.geminiApiKey) throw new OtpTransferError(400,"가져올 기본정보가 없습니다."); const code=String(crypto.randomInt(0,1000000)).padStart(6,"0"); const key=storeKey(owner,code), value=encrypt(owner,config); const remote=await redis(["SET",key,value,"EX",ttl,"NX"]); if(remote===null) memory.set(key,{value,exp:Date.now()+ttl*1000}); return { code, expiresIn:ttl }; }
export async function redeemOtp(ownerEmail: string, code: string) { const owner=ownerEmail.trim().toLowerCase(); if(!/^\d{6}$/.test(code)) throw new OtpTransferError(400,"6자리 숫자 코드를 입력해 주세요."); const k=storeKey(owner,code); const remote=await redis(["GETDEL",k]); const value=remote===null?memory.get(k)?.value:remote; memory.delete(k); if(!value) throw new OtpTransferError(404,"코드가 만료되었거나 이미 사용되었습니다."); return decrypt(owner,value); }
