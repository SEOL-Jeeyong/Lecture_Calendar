import { NextRequest, NextResponse } from "next/server";
import { getServerUserConfig } from "@/lib/serverUserConfig";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const lat = Number(body.lat);
    const lon = Number(body.lon);
    const clientApiKey = (body.tmapApiKey || "").trim();

    if (isNaN(lat) || isNaN(lon)) {
      return NextResponse.json(
        { success: false, message: "유효한 위도와 경도 좌표가 필요합니다." },
        { status: 400 }
      );
    }

    const serverConfig = await getServerUserConfig();
    const appKey =
      clientApiKey ||
      serverConfig.tmapApiKey ||
      (process.env.TMAP_API_KEY || "").trim() ||
      (process.env.NEXT_PUBLIC_TMAP_API_KEY || "").trim();

    const url = `https://apis.openapi.sk.com/tmap/geo/reversegeocoding?version=1&lat=${lat}&lon=${lon}&coordType=WGS84GEO&addressType=A04`;

    const res = await fetch(url, {
      headers: {
        appKey,
        Accept: "application/json",
      },
      cache: "no-store",
    });

    if (!res.ok) {
      return NextResponse.json(
        { success: false, message: `T맵 역지오코딩 오류 (HTTP ${res.status})` },
        { status: 200 }
      );
    }

    const data = await res.json();
    const addressInfo = data?.addressInfo;
    const fullAddress = (addressInfo?.fullAddress || "").trim();

    if (!fullAddress) {
      return NextResponse.json(
        { success: false, message: "해당 위치의 도로명 주소를 찾을 수 없습니다." },
        { status: 200 }
      );
    }

    return NextResponse.json({
      success: true,
      fullAddress,
      city_do: addressInfo.city_do || "",
      gu_gun: addressInfo.gu_gun || "",
      roadName: addressInfo.roadName || "",
      buildingName: addressInfo.buildingName || "",
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error?.message || "역지오코딩 처리 실패" },
      { status: 500 }
    );
  }
}
