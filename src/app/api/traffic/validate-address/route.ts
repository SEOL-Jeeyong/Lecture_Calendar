import { NextRequest, NextResponse } from "next/server";
import { getServerUserConfig } from "@/lib/serverUserConfig";

/**
 * 완성형 한글(가-힣)이나 영문/숫자 없이 자음/모음(초성)만으로 구성된 미완성 입력 감지
 */
function isPureHangulJamo(str: string): boolean {
  const hasCompleteHangul = /[가-힣]/.test(str);
  const hasAlphanumeric = /[a-zA-Z0-9]/.test(str);
  const hasJamo = /[ㄱ-ㅎㅏ-ㅣ]/.test(str);
  // 자모음이 포함되어 있으나 완성형 글자나 영문/숫자가 전혀 없는 초성 검색어 차단
  return hasJamo && !hasCompleteHangul && !hasAlphanumeric;
}

/**
 * T맵의 초성 자동완성(예: 'ㄴㄴㄴㄹ' -> '낭낭노래방')이나 지오코딩의 임의 매칭을 방지하기 위해,
 * 검색어의 텍스트가 검색 결과(명칭 또는 도로명/지번 주소)와 실제로 연관되어 있는지 검증
 */
function isMatchRealText(query: string, poi: any, coord: any): boolean {
  const qClean = query.replace(/\s+/g, "").toLowerCase();

  // 1) POI 검색 결과 검증
  if (poi) {
    const poiName = (poi.name || "").replace(/\s+/g, "").toLowerCase();
    const poiRoad = (poi.newAddressList?.newAddress?.[0]?.fullAddressRoad || "").replace(/\s+/g, "").toLowerCase();
    const poiOld = ((poi.upperAddrName || "") + (poi.middleAddrName || "") + (poi.lowerAddrName || "")).replace(/\s+/g, "").toLowerCase();

    if (poiName.includes(qClean) || qClean.includes(poiName)) return true;
    if (poiRoad.includes(qClean) || poiOld.includes(qClean)) return true;

    // 공백 기준 2글자 이상 키워드 일치 여부
    const tokens = query.split(/\s+/).filter((t) => t.length >= 2);
    for (const t of tokens) {
      const tc = t.toLowerCase();
      if (poiName.includes(tc) || poiRoad.includes(tc) || poiOld.includes(tc)) return true;
    }
  }

  // 2) 세부 지오코딩 결과 검증
  if (coord) {
    const geoRoad = (
      (coord.city_do || "") +
      (coord.gu_gun || "") +
      (coord.newRoadName || "") +
      (coord.newBuildingIndex || "")
    ).replace(/\s+/g, "").toLowerCase();
    const geoOld = (
      (coord.city_do || "") +
      (coord.gu_gun || "") +
      (coord.legalDong || "") +
      (coord.bunji || "")
    ).replace(/\s+/g, "").toLowerCase();
    const bldName = (coord.buildingName || coord.newBuildingName || "").replace(/\s+/g, "").toLowerCase();

    if (bldName && (bldName.includes(qClean) || qClean.includes(bldName))) return true;
    if (geoRoad.includes(qClean) || geoOld.includes(qClean)) return true;

    const tokens = query.split(/\s+/).filter((t) => t.length >= 2);
    for (const t of tokens) {
      const tc = t.toLowerCase();
      if ((bldName && bldName.includes(tc)) || geoRoad.includes(tc) || geoOld.includes(tc)) return true;
    }
  }

  return false;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const address = (body.address || "").trim();
    const clientApiKey = (body.tmapApiKey || "").trim();

    if (!address) {
      return NextResponse.json({ valid: false, message: "주소가 비어 있습니다." });
    }

    // 초성만 입력된 경우(예: 'ㄴㄴㄴㄹ', 'ㄴㄴㄴㄴㄴ')는 완성된 주소/장소가 아니므로 즉시 무효 처리
    if (isPureHangulJamo(address)) {
      return NextResponse.json({
        valid: false,
        message: "T맵에서 검색되지 않는 주소입니다.",
      });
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
            // T맵의 초성 검색(Choseong)으로 엉뚱한 상호명이 매칭된 것이 아닌지 실제 텍스트 연관성 확인
            if (isMatchRealText(address, first, null)) {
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
          if (hasValidMatch && lat && lon && !isNaN(Number(lat)) && !isNaN(Number(lon)) && isMatchRealText(address, null, first)) {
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
