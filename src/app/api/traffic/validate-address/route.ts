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

    // 1차: T맵 공식 주소 지오코딩 API (/tmap/geo/fullAddrGeo) - 지명, 도로명주소, 지번주소 판별
    try {
      const geoUrl = `https://apis.openapi.sk.com/tmap/geo/fullAddrGeo?version=1&fullAddr=${encodeURIComponent(address)}&coordType=WGS84GEO`;
      const geoRes = await fetch(geoUrl, {
        headers: { appKey, Accept: "application/json" },
        cache: "no-store",
      });

      if (geoRes.ok && geoRes.status !== 204) {
        const geoData = await geoRes.json();
        const coords = geoData?.coordinateInfo?.coordinate;
        if (Array.isArray(coords) && coords.length > 0) {
          const first = coords[0];
          const matchFlag = (first.matchFlag || "").trim();
          const newMatchFlag = (first.newMatchFlag || "").trim();
          const isMatchFailed = matchFlag === "N55" || newMatchFlag === "N55";

          const addrSummary = [
            first.city_do,
            first.gu_gun,
            first.eup_myun,
            first.legalDong,
            first.adminDong,
            first.ri,
            first.bunji,
            first.newRoadName,
            first.newBuildingIndex,
            first.buildingName,
            first.newBuildingName,
          ]
            .filter(Boolean)
            .join(" ");

          const firstToken = address
            .split(/\s+/)[0]
            .replace(/(특별시|광역시|특별자치시|특별자치도|도|시)$/, "");
          const isActualMatch = Boolean(firstToken && addrSummary.includes(firstToken));

          const lat = first.lat || first.newLat;
          const lon = first.lon || first.newLon;
          if (!isMatchFailed && isActualMatch && lat && lon && !isNaN(Number(lat)) && !isNaN(Number(lon))) {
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
      // 2차 POI 검색으로 폴백
    }

    // 2차: 동 명칭이 생략된 주소(예: '경기도 화성시 병점구 성호1차아파트') 등 건물/장소 보완 검색 (/tmap/pois)
    try {
      const poiUrl = `https://apis.openapi.sk.com/tmap/pois?version=1&searchKeyword=${encodeURIComponent(address)}&count=5`;
      const poiRes = await fetch(poiUrl, {
        headers: { appKey, Accept: "application/json" },
        cache: "no-store",
      });

      if (poiRes.ok && poiRes.status !== 204) {
        const poiText = await poiRes.text();
        if (poiText && poiText.trim()) {
          const poiData = JSON.parse(poiText);
          const pois = poiData?.searchPoiInfo?.pois?.poi;
          if (Array.isArray(pois) && pois.length > 0) {
            const matchedPoi = pois.find((p: any) => {
              const cleanName = (p.name || "").replace(/\[.*?\]/g, "").trim();
              const addrTokens = [p.upperAddrName, p.middleAddrName, p.lowerAddrName, p.detailAddrName, p.roadName]
                .filter(Boolean)
                .join(" ")
                .split(/\s+/);
              const upperBiz = (p.upperBizName || "").replace(/\\/g, "");
              const middleBiz = (p.middleBizName || "").replace(/\\/g, "");

              if ((upperBiz === "AOI" || p.collectionType === "address") && addrTokens.includes(address)) {
                return true;
              }
              if (upperBiz === "건물/시설" || middleBiz === "교통시설" || middleBiz === "행정기관") {
                const normalizedQuery = address.replace(/[0-9]+차/g, "");
                if (cleanName === address || cleanName === normalizedQuery) return true;
                const qTokens = address.split(/\s+/);
                if (qTokens.length >= 2 && qTokens.some((t: string) => addrTokens.includes(t))) {
                  const lastToken = qTokens[qTokens.length - 1].replace(/[0-9]+차/g, "");
                  if (cleanName.includes(lastToken) || lastToken.includes(cleanName)) return true;
                }
              }
              return false;
            });

            if (matchedPoi) {
              const lat = matchedPoi.frontLat || matchedPoi.noorLat;
              const lon = matchedPoi.frontLon || matchedPoi.noorLon;
              if (lat && lon && !isNaN(Number(lat)) && !isNaN(Number(lon))) {
                return NextResponse.json({
                  valid: true,
                  lat: Number(lat),
                  lon: Number(lon),
                  name: matchedPoi.name,
                  addressType: "poi",
                });
              }
            }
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
