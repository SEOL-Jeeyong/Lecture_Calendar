import { NextRequest, NextResponse } from "next/server";
import { resolveEffectiveServerKey } from "@/lib/serverUserConfig";

type ValidationFailure = { code: string; message: string; upstreamStatus?: number };

function upstreamFailure(status: number): ValidationFailure {
  if (status === 401) return { code: "TMAP_AUTH_ERROR", upstreamStatus: status, message: "T맵 API 키 인증에 실패했습니다 (HTTP 401). 등록한 API 키를 확인해 주세요." };
  if (status === 403) return { code: "TMAP_PERMISSION_ERROR", upstreamStatus: status, message: "T맵 API 접근이 거부되었습니다 (HTTP 403). API 키의 사용 권한과 이용 한도를 확인해 주세요." };
  if (status === 429) return { code: "TMAP_RATE_LIMIT", upstreamStatus: status, message: "T맵 API 호출 한도를 초과했습니다 (HTTP 429). 잠시 후 다시 시도하거나 API 이용 한도를 확인해 주세요." };
  return { code: "TMAP_UPSTREAM_ERROR", upstreamStatus: status, message: `T맵 주소 검색 요청에 실패했습니다 (HTTP ${status}). 잠시 후 다시 시도해 주세요.` };
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const address = (body.address || "").trim();
    const clientApiKey = (body.tmapApiKey || "").trim();

    if (!address) {
      return NextResponse.json({ valid: false, message: "주소가 비어 있습니다." });
    }

    const { apiKey: appKey, message: keyMessage } = await resolveEffectiveServerKey("tmap", clientApiKey, req, {
      allowWhenExpired: true,
    });
    if (!appKey) {
      return NextResponse.json({ valid: false, code: "TMAP_KEY_MISSING", message: keyMessage || "T맵 API 키가 설정되어 있지 않습니다. API 키를 등록해 주세요." });
    }
    const failures: ValidationFailure[] = [];
    let hadCandidates = false;
    const recordFailure = (status: number) => {
      const failure = upstreamFailure(status);
      failures.push(failure);
      return failure;
    };

    // 1차: T맵 공식 주소 지오코딩 API (/tmap/geo/fullAddrGeo) - 지명, 도로명주소, 지번주소 판별
    try {
      const geoUrl = `https://apis.openapi.sk.com/tmap/geo/fullAddrGeo?version=1&fullAddr=${encodeURIComponent(address)}&coordType=WGS84GEO`;
      const geoRes = await fetch(geoUrl, {
        headers: { appKey, Accept: "application/json" },
        cache: "no-store",
      });
      if (!geoRes.ok) {
        const failure = recordFailure(geoRes.status);
        if ([401, 403, 429].includes(geoRes.status)) return NextResponse.json({ valid: false, ...failure });
      }

      if (geoRes.ok && geoRes.status !== 204) {
        const geoData = await geoRes.json();
        const coords = geoData?.coordinateInfo?.coordinate;
        if (Array.isArray(coords) && coords.length > 0) {
          hadCandidates = true;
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
      failures.push({ code: "TMAP_CONNECTION_ERROR", message: "T맵 주소 검색 중 통신 오류가 발생했거나 응답을 해석하지 못했습니다. 잠시 후 다시 시도해 주세요." });
      // 2차 POI 검색으로 폴백
    }

    // 2차: 동 명칭이 생략된 주소(예: '경기도 화성시 병점구 성호1차아파트') 등 건물/장소 보완 검색 (/tmap/pois)
    try {
      const poiUrl = `https://apis.openapi.sk.com/tmap/pois?version=1&searchKeyword=${encodeURIComponent(address)}&count=5`;
      const poiRes = await fetch(poiUrl, {
        headers: { appKey, Accept: "application/json" },
        cache: "no-store",
      });
      if (!poiRes.ok) {
        const failure = recordFailure(poiRes.status);
        if ([401, 403, 429].includes(poiRes.status)) return NextResponse.json({ valid: false, ...failure });
      }

      if (poiRes.ok && poiRes.status !== 204) {
        const poiText = await poiRes.text();
        if (poiText && poiText.trim()) {
          const poiData = JSON.parse(poiText);
          const pois = poiData?.searchPoiInfo?.pois?.poi;
          if (Array.isArray(pois) && pois.length > 0) {
            hadCandidates = true;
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
      failures.push({ code: "TMAP_CONNECTION_ERROR", message: "T맵 주소 검색 중 통신 오류가 발생했거나 응답을 해석하지 못했습니다. 잠시 후 다시 시도해 주세요." });
    }

    if (failures.length) return NextResponse.json({ valid: false, ...failures[0] });
    return NextResponse.json({
      valid: false,
      code: hadCandidates ? "ADDRESS_MATCH_REJECTED" : "ADDRESS_NOT_FOUND",
      message: hadCandidates
        ? "T맵 검색 결과는 있지만 입력 주소와 일치하는 위치를 확인하지 못했습니다. 도로명·건물번호 또는 지번을 포함해 입력해 주세요."
        : "T맵에서 주소 검색 결과가 없습니다. 정확한 주소 또는 건물명을 입력해 주세요.",
    });
  } catch {
    return NextResponse.json(
      { valid: false, code: "ADDRESS_VALIDATION_ERROR", message: "주소 검증 서버에서 오류가 발생했습니다. 잠시 후 다시 시도해 주세요." },
      { status: 200 }
    );
  }
}
