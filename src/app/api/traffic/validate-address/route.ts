import { NextRequest, NextResponse } from "next/server";
import { getServerUserConfig } from "@/lib/serverUserConfig";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const address = (body.address || "").trim();
    const clientApiKey = (body.tmapApiKey || "").trim();

    if (!address) {
      return NextResponse.json({ valid: false, message: "주소가 비어 있습니다." });
    }

    const serverConfig = await getServerUserConfig();
    const appKey =
      clientApiKey ||
      serverConfig.tmapApiKey ||
      (process.env.TMAP_API_KEY || "").trim() ||
      (process.env.NEXT_PUBLIC_TMAP_API_KEY || "").trim();

    // 1차 시도: T맵 FullAddrGeo (도로명/지번 주소 지오코딩)
    try {
      const geoUrl = `https://apis.openapi.sk.com/tmap/geo/fullAddrGeo?version=1&fullAddr=${encodeURIComponent(address)}&coordType=WGS84GEO`;
      const geoRes = await fetch(geoUrl, {
        headers: { appKey, Accept: "application/json" },
        cache: "no-store",
      });

      if (geoRes.ok) {
        const geoData = await geoRes.json();
        const coords = geoData?.coordinateInfo?.coordinate;
        if (Array.isArray(coords) && coords.length > 0) {
          const first = coords[0];
          const lat = first.lat || first.newLat;
          const lon = first.lon || first.newLon;
          if (lat && lon && !isNaN(Number(lat)) && !isNaN(Number(lon))) {
            return NextResponse.json({
              valid: true,
              lat: Number(lat),
              lon: Number(lon),
              addressType: "geo",
            });
          }
        }
      }
    } catch (geoErr) {
      // 2차 시도로 폴백
    }

    // 2차 시도: T맵 POI 통합검색 (건물명, 장소명, 시설명 검색)
    try {
      const poiUrl = `https://apis.openapi.sk.com/tmap/pois?version=1&searchKeyword=${encodeURIComponent(address)}&count=1`;
      const poiRes = await fetch(poiUrl, {
        headers: { appKey, Accept: "application/json" },
        cache: "no-store",
      });

      if (poiRes.ok) {
        const poiData = await poiRes.json();
        const pois = poiData?.searchPoiInfo?.pois?.poi;
        if (Array.isArray(pois) && pois.length > 0) {
          const first = pois[0];
          const lat = first.frontLat || first.noorLat;
          const lon = first.frontLon || first.noorLon;
          if (lat && lon && !isNaN(Number(lat)) && !isNaN(Number(lon))) {
            return NextResponse.json({
              valid: true,
              lat: Number(lat),
              lon: Number(lon),
              addressType: "poi",
            });
          }
        }
      }
    } catch (poiErr) {
      // 실패 처리
    }

    return NextResponse.json({
      valid: false,
      message: "실제 검색되지 않는 주소입니다.",
    });
  } catch (error: any) {
    console.error("validate-address error:", error);
    return NextResponse.json(
      { valid: false, message: error?.message || "주소 검증 서버 오류" },
      { status: 200 }
    );
  }
}
