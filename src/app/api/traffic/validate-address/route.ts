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

    // 1차 시도: T맵 POI 통합검색 (T맵 앱 검색창에서 실제 장소/건물/시설이 검색되는지 최우선 확인)
    try {
      const poiUrl = `https://apis.openapi.sk.com/tmap/pois?version=1&searchKeyword=${encodeURIComponent(address)}&count=5`;
      const poiRes = await fetch(poiUrl, {
        headers: { appKey, Accept: "application/json" },
        cache: "no-store",
      });

      if (poiRes.ok) {
        const poiText = await poiRes.text();
        if (poiText && poiText.trim()) {
          const poiData = JSON.parse(poiText);
          const pois = poiData?.searchPoiInfo?.pois?.poi;
          const totalCount = Number(poiData?.searchPoiInfo?.totalCount || 0);
          if (Array.isArray(pois) && pois.length > 0 && totalCount > 0) {
            const first = pois[0];
            const lat = first.frontLat || first.noorLat;
            const lon = first.frontLon || first.noorLon;
            if (lat && lon && !isNaN(Number(lat)) && !isNaN(Number(lon))) {
              return NextResponse.json({
                valid: true,
                lat: Number(lat),
                lon: Number(lon),
                name: first.name,
                addressType: "poi",
              });
            }
          }
        }
      }
    } catch {
      // 2차 도로명/지번 지오코딩으로 폴백
    }

    // 2차 시도: T맵 FullAddrGeo (세부 도로명/지번 주소 지오코딩 정밀 매칭 확인)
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
          // matchFlag 또는 newMatchFlag 확인 (N55는 SK T맵의 '매칭 실패/매칭 불가' 플래그이므로 제외)
          const matchFlag = (first.matchFlag || "").trim();
          const newMatchFlag = (first.newMatchFlag || "").trim();
          const isMatchFailed = matchFlag === "N55" || newMatchFlag === "N55";
          const hasValidMatch = (matchFlag !== "" || newMatchFlag !== "") && !isMatchFailed;
          const lat = first.lat || first.newLat;
          const lon = first.lon || first.newLon;
          if (hasValidMatch && lat && lon && !isNaN(Number(lat)) && !isNaN(Number(lon))) {
            return NextResponse.json({
              valid: true,
              lat: Number(lat),
              lon: Number(lon),
              addressType: "geo",
            });
          }
        }
      }
    } catch {
      // 실패 처리
    }

    return NextResponse.json({
      valid: false,
      message: "T맵에서 검색되지 않는 주소입니다.",
    });
  } catch (error: any) {
    console.error("validate-address error:", error);
    return NextResponse.json(
      { valid: false, message: error?.message || "주소 검증 서버 오류" },
      { status: 200 }
    );
  }
}
