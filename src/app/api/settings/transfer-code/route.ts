import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { createOtp, redeemOtp, OtpTransferError } from "@/lib/otpTransfer";
export const runtime="nodejs"; export const dynamic="force-dynamic";
export async function POST(req: NextRequest) { try { if(req.nextUrl.origin!==new URL(req.url).origin) return NextResponse.json({error:"잘못된 요청입니다."},{status:403}); const s:any=await getServerSession(authOptions); const email=s?.user?.email; if(!email) return NextResponse.json({error:"Google 로그인 후 이용해 주세요."},{status:401}); const body=await req.json(); const out=body.action==="create"?await createOtp(email,body.config):body.action==="redeem"?await redeemOtp(email,String(body.code||"")):(()=>{throw new OtpTransferError(400,"잘못된 요청입니다.");})(); return NextResponse.json({success:true,...(body.action==="create"?out:{config:out})},{headers:{"Cache-Control":"no-store, private"}}); } catch(e:any) { const x=e instanceof OtpTransferError?e:new OtpTransferError(500,"처리 중 오류가 발생했습니다."); return NextResponse.json({error:x.message},{status:x.status,headers:{"Cache-Control":"no-store, private"}}); } }
