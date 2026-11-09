import { NextRequest, NextResponse } from "next/server";
import {
  DEFAULT_ORIGIN_ADDRESS,
  extractRegionHint,
  extractEduOfficeJurisdiction,
  GYEONGGI_SOUTH_CITIES,
  isAcheongCenter,
  resolveShortLocationName,
  isKoreanPredicateOrEnding,
  getArrivalBufferMinutes,
  isLikelyAddress,
  extractSimpleRegion,
  ArrivalBufferRule,
  parseKstDate,
  formatKstIsoString,
} from "@/lib/traffic";
import { getServerUserConfig, resolveEffectiveServerKey } from "@/lib/serverUserConfig";

interface ResolvedPoint {
  name: string;
  address: string;
  shortRegion: string; // 예: "화성시 병점동", "화성시 신동", "파주시 문산읍"
  lat: string;
  lon: string;
}

/**
 * 검색어 후보군 생성 (행정구역 보정 및 학교 약칭 확장 - 공백 포함 검색어 지원)
 */
function buildSearchCandidates(rawQuery: string): string[] {
  const q = rawQuery.trim();
  if (!q) return [];

  const candidates: string[] = [];

  // 0. 단축 장소명 매핑 (예: "아청센터" -> "화성시 마인드스탭센터", "쉼센터" -> "경기남부 스마트쉼센터")
  const resolvedShort = resolveShortLocationName(q);
  if (resolvedShort !== q) {
    candidates.push(resolvedShort);
  }

  // 1. 화성시 등 비공식/신설 예정 구 명칭('효행구', '만세구', '당성구', '병점구', '동탄구', '향남구', '봉담구' 등) 제거한 후보를 최우선 배치
  const withoutFakeGu = q
    .replace(/(화성시)\s+[가-힣]+구\s+/, "$1 ")
    .replace(/([가-힣]+시)\s+(?:병점구|동탄구|향남구|봉담구|효행구|만세구|당성구)\s+/, "$1 ");
  const baseQuery = withoutFakeGu !== q ? withoutFakeGu : q;

  // 1-1. 서로 다른 시/군 명칭이 결합된 오류 검색어 정제 (예: "화성 오산고등학교", "화성 오산고")
  // 오산, 수원, 용인 등 화성 인근 지자체 학교인 경우 앞의 '화성'을 분리하여 올바른 후보 생성
  const mixedCityMatch = baseQuery.match(/^(?:화성시?)\s+(오산|수원|용인|평택|안산|군포|의왕)([가-힣0-9]+)$/);
  if (mixedCityMatch) {
    const neighborCity = mixedCityMatch[1];
    const restName = mixedCityMatch[2];
    candidates.push(`${neighborCity}${restName}`);
    candidates.push(`${neighborCity}시 ${restName}`);
  }

  // 1-2. 학교명에 '오산고' 등 경기 남부 지자체 약칭이 포함되어 있는 경우 '오산시 오산고등학교' 등 후보 추가
  if (baseQuery.includes("오산고") || baseQuery.includes("오산중") || baseQuery.includes("오산초")) {
    candidates.push(baseQuery.replace(/화성시?\s*/, ""));
    candidates.push(`오산시 ${baseQuery.replace(/화성시?\s*|오산시?\s*/, "")}`);
    candidates.push(`경기도 ${baseQuery.replace(/화성시?\s*|오산시?\s*/, "")}`);
  }

  // 2. 학교/유치원 약칭(예: "의정부여고" -> "의정부여자고등학교", "수달초" -> "수달초등학교", "미산중" -> "미산중학교", "오동고" -> "오동고등학교", "영산대" -> "영산대학교", "오미유" -> "오미유치원") 우선 확장
  // (동사/형용사/어미인 경우 절대 확장하지 않음)
  if (!isKoreanPredicateOrEnding(baseQuery)) {
    const expandedBase = resolveShortLocationName(baseQuery);
    if (expandedBase !== baseQuery && !candidates.includes(expandedBase)) {
      candidates.push(expandedBase);
    }
    if (/[가-힣A-Za-z0-9]+여중(?:교|학교)?$/.test(baseQuery) && !baseQuery.endsWith("여자중학교")) {
      candidates.push(baseQuery.replace(/여중(?:교|학교)?$/, "여자중학교"));
    } else if (/[가-힣A-Za-z0-9]+여고(?:교|등학교)?$/.test(baseQuery) && !baseQuery.endsWith("여자고등학교")) {
      candidates.push(baseQuery.replace(/여고(?:교|등학교)?$/, "여자고등학교"));
    } else if (/[가-힣A-Za-z0-9]+여대(?:학교)?$/.test(baseQuery) && !baseQuery.endsWith("여자대학교")) {
      candidates.push(baseQuery.replace(/여대(?:학교)?$/, "여자대학교"));
    } else if (/[가-힣A-Za-z0-9]+중교$/.test(baseQuery)) {
      candidates.push(baseQuery.replace(/중교$/, "중학교"));
    } else if (/[가-힣A-Za-z0-9]+고교$/.test(baseQuery)) {
      candidates.push(baseQuery.replace(/고교$/, "고등학교"));
    } else if (/[가-힣A-Za-z0-9]+초교$/.test(baseQuery)) {
      candidates.push(baseQuery.replace(/초교$/, "초등학교"));
    } else if (/[가-힣A-Za-z0-9]*얼집$/.test(baseQuery)) {
      candidates.push(baseQuery.replace(/얼집$/, "어린이집"));
    }
  }

  // 3. 기본 검색어 (비공식 구 제거본 및 원본)
  candidates.push(baseQuery);
  if (baseQuery !== q) {
    candidates.push(q);
  }

  // 4. 동/읍/면 + 건물/아파트명 축약 후보 (예: "화성시 병점동 성호아파트")
  if (baseQuery.includes("성호1차아파트")) {
    candidates.push(baseQuery.replace("성호1차아파트", "성호아파트"));
  }
  const dongAndPlace = baseQuery.match(/([가-힣0-9]+(?:동|읍|면)\s+.+)$/);
  if (dongAndPlace && dongAndPlace[1] && !candidates.includes(dongAndPlace[1])) {
    candidates.push(dongAndPlace[1]);
  }

  return Array.from(new Set(candidates));
}

/**
 * T맵 Full Text Geocoding API (/tmap/geo/fullAddrGeo)를 통해 주소 좌표 조회
 */
async function tryGeocoding(
  addrKeyword: string,
  appKey: string,
  displayName?: string,
  rawAddress?: string
): Promise<ResolvedPoint | null> {
  try {
    const geoUrl = `https://apis.openapi.sk.com/tmap/geo/fullAddrGeo?version=1&format=json&coordType=WGS84GEO&fullAddr=${encodeURIComponent(
      addrKeyword
    )}`;

    const res = await fetch(geoUrl, {
      method: "GET",
      headers: {
        Accept: "application/json",
        appKey,
      },
      cache: "no-store",
    });

    if (res.status === 401 || res.status === 403) {
      throw new Error("TMAP_AUTH_ERROR");
    }

    if (res.ok && res.status !== 204) {
      const data = await res.json();
      const coord = data?.coordinateInfo?.coordinate?.[0];
      if (coord) {
        const lat = coord.newLat || coord.lat || coord.newLatEntr || coord.latEntr;
        const lon = coord.newLon || coord.lon || coord.newLonEntr || coord.lonEntr;
        if (lat && lon) {
          return {
            name: displayName || addrKeyword,
            address: rawAddress || addrKeyword,
            shortRegion: [coord.gu_gun, coord.legalDong].filter(Boolean).join(" "),
            lat: String(lat),
            lon: String(lon),
          };
        }
      }
    }
  } catch (err: any) {
    if (err?.message === "TMAP_AUTH_ERROR") throw err;
  }
  return null;
}

/**
 * 위도/경도(WGS84) 간 직선 거리 계산 (Haversine 공식, 단위: km)
 */
function getDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  if (isNaN(lat1) || isNaN(lon1) || isNaN(lat2) || isNaN(lon2)) return 999999;
  const R = 6371; // 지구 반경 (km)
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// 기본 출발지(미등록 시 기본: 서울시청) 좌표
const DEFAULT_HOME_COORDS = { lat: 37.5665, lon: 126.9780 };

/**
 * T맵 POI 통합검색 API (/tmap/pois)를 통해 장소 좌표 조회
 */
async function tryPoiSearch(
  keyword: string,
  appKey: string,
  regionHint?: string,
  displayName?: string,
  originCoords?: { lat: number; lon: number },
  jurisdictions?: string[],
  isAddressLookup: boolean = false
): Promise<ResolvedPoint | null> {
  try {
    const poiUrl = `https://apis.openapi.sk.com/tmap/pois?version=1&format=json&count=15&searchKeyword=${encodeURIComponent(
      keyword
    )}&reqCoordType=WGS84GEO&resCoordType=WGS84GEO`;

    const res = await fetch(poiUrl, {
      method: "GET",
      headers: {
        Accept: "application/json",
        appKey,
      },
      cache: "no-store",
    });

    if (res.status === 401 || res.status === 403) {
      throw new Error("TMAP_AUTH_ERROR");
    }

    if (res.ok && res.status !== 204) {
      const data = await res.json();
      const poiList: any[] = data?.searchPoiInfo?.pois?.poi;
      if (Array.isArray(poiList) && poiList.length > 0) {
        let selectedPoi = poiList[0];

        // 검색어가 학교/교육기관인지 확인
        const isSchoolSearch =
          /(초등학교|중학교|고등학교|대학교|학교|초교|중교|고교|유치원|어린이집)/.test(keyword) ||
          Boolean(displayName && /(초등학교|중학교|고등학교|대학교|학교|초교|중교|고교|유치원|어린이집)/.test(displayName));

        const baseCoords = originCoords || DEFAULT_HOME_COORDS;

        let activePool: any[] = poiList;

        // [사용자 절대 대원칙]
        // 1. '기관주소'가 이미 존재하는 경우(isAddressLookup === true):
        //    사용자가 지정한 주소지(서울, 춘천 등 전국 어디든) 그대로 위치를 지오코딩/매칭해야 하므로 임의의 지역 계층 필터를 절대 적용하지 않음!
        // 2. '기관주소'가 전혀 없고 기관명/제목만 있는 경우(isAddressLookup === false):
        //    어디에 있는 학교/기관인지 알 수 없으므로, (화성 → 경기남부 → 경기도 → 전국) 순서의 4단계 계층 탐색이 100% 작동함!
        if (!isAddressLookup) {
          const tier1List: any[] = [];   // 1단계: 화성시 관내 (최우선)
          const tier1_5List: any[] = []; // 교육청((교)) 관할 경기남부 (예: 화성오산(교)의 오산시)
          const tier2List: any[] = [];   // 2단계: 경기남부 관내 (오산, 수원, 용인, 평택, 안산, 군포, 의왕, 안양, 과천, 성남, 시흥 등)
          const tier3List: any[] = [];   // 3단계: 경기도 전체 관내 (파주, 고양, 구리, 남양주, 포천 등 경기북부 포함)
          const tier4List: any[] = [];   // 4단계: 전국 (서울, 인천 및 타 시·도)

          for (const p of poiList) {
            const upper = p.upperAddrName || "";
            const middle = p.middleAddrName || "";
            const lower = p.lowerAddrName || "";
            const name = p.name || "";
            const addrOnly = `${upper} ${middle} ${lower}`;
            const isGyeonggi = upper.includes("경기");

            // 교육지원청((교)) 관할(예: 화성오산(교)) 명시 시 관할 내 우선 분류
            // (주의: 학교명(name)이 아닌 실제 행정구역 주소(addrOnly)가 해당 관할 지자체인 경우에만 인정)
            if (jurisdictions && jurisdictions.length > 0 && isGyeonggi) {
              const isUnderOffice = jurisdictions.some((j) => addrOnly.includes(j) || middle.includes(j));
              if (isUnderOffice) {
                if (middle.includes("화성") || addrOnly.includes("화성시")) {
                  tier1List.push(p);
                } else {
                  tier1_5List.push(p);
                }
                continue;
              }
            }

            // 1단계: 화성시 관내
            if (middle.includes("화성") || (isGyeonggi && addrOnly.includes("화성시"))) {
              tier1List.push(p);
            }
            // 2단계: 경기남부 관내 (화성 인접 및 한강 이남 경기남부 지자체)
            else if (
              isGyeonggi &&
              GYEONGGI_SOUTH_CITIES.some((city) => middle.includes(city) || addrOnly.includes(city))
            ) {
              tier2List.push(p);
            }
            // 3단계: 경기도 전체 관내 (경기북부 포함 경기도 전역)
            else if (isGyeonggi) {
              tier3List.push(p);
            }
            // 4단계: 전국 (서울, 인천 및 타 시·도)
            else {
              tier4List.push(p);
            }
          }

          // [계층적 풀 격리] 상위 티어에 후보가 단 하나라도 존재하면 하위 티어는 아예 후보 풀에 진입 불가
          if (tier1List.length > 0) {
            activePool = tier1List; // 1단계: 화성시 관내
          } else if (tier1_5List.length > 0) {
            activePool = tier1_5List; // 1.5단계: 교육청 관할 경기남부
          } else if (tier2List.length > 0) {
            activePool = tier2List; // 2단계: 경기남부 관내
          } else if (tier3List.length > 0) {
            activePool = tier3List; // 3단계: 경기도 전체 관내
          } else {
            activePool = tier4List; // 4단계: 전국
          }
        }

        // 선택된 계층 풀(activePool) 내부에서 학교 일치, 명칭 정확도, 지역 힌트, 거리 순으로 정렬
        const scoredPois = activePool.map((p) => {
          const lat = Number(p.frontLat && p.frontLat !== "0.0" ? p.frontLat : p.noorLat);
          const lon = Number(p.frontLon && p.frontLon !== "0.0" ? p.frontLon : p.noorLon);
          const distKm = getDistanceKm(baseCoords.lat, baseCoords.lon, lat, lon);

          const upper = p.upperAddrName || "";
          const middle = p.middleAddrName || "";
          const lower = p.lowerAddrName || "";
          const name = p.name || "";
          const fullAddr = `${upper} ${middle} ${lower} ${name}`;

          let score = 0;
          const isPoiSchool = /(초등학교|중학교|고등학교|대학교|학교|초교|중교|고교|유치원|어린이집)/.test(name);

          // 1. 학교 검색일 때 학교 POI 강력 우선 보장 (엉뚱한 인쇄소/빌딩/상호 배제)
          if (isSchoolSearch) {
            if (isPoiSchool) {
              score += 20000;
            } else {
              score -= 15000;
            }
          }

          // 2. 명칭 정확도 점수
          const pureKey = keyword.replace(/\s+/g, "");
          const pureName = name.replace(/\s+/g, "");
          const pureDisplay = (displayName || "").replace(/\s+/g, "");
          if (pureName === pureKey || (pureDisplay && pureName === pureDisplay)) {
            score += 8000;
          } else if (pureName.includes(pureKey) || pureKey.includes(pureName)) {
            score += 4000;
          }

          // 3. 지역 힌트 일치 가산점 (명시적 지역 힌트가 있다면 최우선)
          if (regionHint && (fullAddr.includes(regionHint) || middle.includes(regionHint))) {
            score += 10000;
          }

          // 4. 거리 점수: 출발지와 가까울수록 점수 우위 (1km당 5점 감점, 최대 3000점 감점)
          score -= Math.min(distKm * 5, 3000);

          return { poi: p, score, distKm };
        });

        // 최고 점수 순으로 정렬하여 1위 POI 선택
        scoredPois.sort((a, b) => b.score - a.score);
        if (scoredPois.length > 0) {
          selectedPoi = scoredPois[0].poi;
        }

        const lat = selectedPoi.frontLat && selectedPoi.frontLat !== "0.0" ? selectedPoi.frontLat : selectedPoi.noorLat;
        const lon = selectedPoi.frontLon && selectedPoi.frontLon !== "0.0" ? selectedPoi.frontLon : selectedPoi.noorLon;

        const addrParts = [
          selectedPoi.upperAddrName,
          selectedPoi.middleAddrName,
          selectedPoi.lowerAddrName,
          selectedPoi.detailAddrName,
          selectedPoi.firstNo
            ? selectedPoi.secondNo && selectedPoi.secondNo !== "0"
              ? `${selectedPoi.firstNo}-${selectedPoi.secondNo}`
              : selectedPoi.firstNo
            : "",
        ].filter(Boolean);

        const shortRegion = [selectedPoi.middleAddrName, selectedPoi.lowerAddrName]
          .filter(Boolean)
          .join(" ");

        const roadAddress =
          selectedPoi.newAddressList?.newAddress?.[0]?.fullAddressRoad || addrParts.join(" ");

        if (lat && lon) {
          return {
            name: displayName || selectedPoi.name || keyword,
            address: roadAddress || addrParts.join(" "),
            shortRegion: shortRegion || selectedPoi.upperAddrName || "",
            lat: String(lat),
            lon: String(lon),
          };
        }
      }
    }
  } catch (err: any) {
    if (err?.message === "TMAP_AUTH_ERROR") throw err;
  }
  return null;
}

/**
 * T맵 POI 통합검색 및 주소 검색을 통해 좌표(WGS84) 조회
 * [위치 조회 대원칙]
 * 1. 기관명/기관주소로 검색한다.
 * 2. 기관주소가 있다면 기관명보다 무조건 우선(1순위)으로 지오코딩 및 주소 POI 검색을 수행한다.
 * 3. 주소로 좌표를 찾을 수 없거나 주소가 없을 때만 기관명 및 검색어 POI 검색을 수행한다.
 */
async function resolveLocationWithTmap(
  query: string,
  appKey: string,
  preferredOrgName?: string,
  fallbackAddress?: string,
  originCoords?: { lat: number; lon: number }
): Promise<ResolvedPoint | null> {
  // 1. 유효한 도로명/지번 주소 후보 탐색 (주소 최우선 원칙)
  const cleanFallback = fallbackAddress && isLikelyAddress(fallbackAddress) ? fallbackAddress.trim() : "";
  const cleanQuery = isLikelyAddress(query) ? query.trim() : "";
  const primaryAddress = cleanFallback || cleanQuery || (fallbackAddress ? fallbackAddress.trim() : "");

  // 표시명 결정 (기관명이 지정되어 있다면 기관명을 우선 표시명으로 사용)
  const orgDisplayName = preferredOrgName?.trim() || (!isLikelyAddress(query) ? query.trim() : "") || primaryAddress;

  // '(교)' 교육청/교육지원청 관할 지자체 목록 추출 (예: 화성오산(교) -> ["화성시", "오산시", "화성", "오산"])
  const jurisdictions = [
    ...extractEduOfficeJurisdiction(query),
    ...extractEduOfficeJurisdiction(preferredOrgName || ""),
    ...extractEduOfficeJurisdiction(fallbackAddress || ""),
  ];

  // 1단계: [주소 최우선 원칙] 기관주소가 있다면 기관명보다 무조건 우선하여 주소 검색 수행
  if (primaryAddress) {
    const addressCandidates = buildSearchCandidates(primaryAddress);

    // (1) T맵 주소 Full Text Geocoding API (/tmap/geo/fullAddrGeo) 최우선 시도
    for (const addr of addressCandidates) {
      const point = await tryGeocoding(addr, appKey, orgDisplayName, primaryAddress);
      if (point) return point;
    }

    // (2) T맵 주소 기반 POI 통합검색 API (/tmap/pois) 시도 (기관주소 검색이므로 지역 계층 필터 미적용)
    for (const addr of addressCandidates) {
      const point = await tryPoiSearch(addr, appKey, extractRegionHint(addr), orgDisplayName, originCoords, jurisdictions, true);
      if (point) return point;
    }
  }

  // 2단계: 주소가 없거나 주소로 검색되지 않은 경우, 기관명 및 검색어 기반 POI 검색 수행
  // 👉 [핵심 대원칙] '기관주소'가 없을 때만 (화성 → 경기남부 → 경기도 → 전국) 순으로 도착지를 검색!
  const rawCandidates: string[] = [];
  if (preferredOrgName && preferredOrgName.trim()) {
    rawCandidates.push(...buildSearchCandidates(preferredOrgName.trim()));
  }
  if (query && query.trim() && !isLikelyAddress(query)) {
    // 단순 과목명/주제명(예: '도박예방', '자살예방', '개인정보') 단독인 경우 후보에서 제외
    const trimmedQ = query.trim();
    if (!/^(도박|예방|치유|교육|연수|특강|강의|개인정보|자살예방|성교육|진로|중독)$/.test(trimmedQ)) {
      rawCandidates.push(...buildSearchCandidates(trimmedQ));
    }
  }
  if (primaryAddress) {
    rawCandidates.push(...buildSearchCandidates(primaryAddress));
  }

  const candidates = Array.from(new Set(rawCandidates));
  const regionHint =
    extractRegionHint(query) ||
    extractRegionHint(preferredOrgName || "") ||
    extractRegionHint(fallbackAddress || "");

  // 1차: T맵 POI 통합검색 API (/tmap/pois) (기관주소 없음 -> 화성 -> 경기남부 -> 경기도 -> 전국 계층 순서로 탐색!)
  for (const keyword of candidates) {
    const point = await tryPoiSearch(keyword, appKey, regionHint, orgDisplayName, originCoords, jurisdictions, false);
    if (point) return point;
  }

  // 2차 폴백: T맵 Full Text Geocoding API (/tmap/geo/fullAddrGeo)
  for (const addrKeyword of candidates) {
    const point = await tryGeocoding(addrKeyword, appKey, orgDisplayName, fallbackAddress);
    if (point) return point;
  }

  return null;
}

/**
 * Date 객체를 한국 표준시(KST, +0900) 기준 ISO-8601 문자열(YYYY-MM-DDTHH:mm:ss+0900)로 변환
 */
function formatKstPredictionTime(date: Date): string {
  const kstMs = date.getTime() + 9 * 60 * 60 * 1000;
  const kst = new Date(kstMs);
  const yyyy = kst.getUTCFullYear();
  const mm = String(kst.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(kst.getUTCDate()).padStart(2, "0");
  const hh = String(kst.getUTCHours()).padStart(2, "0");
  const min = String(kst.getUTCMinutes()).padStart(2, "0");
  const ss = String(kst.getUTCSeconds()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}+0900`;
}

/**
 * 한국 표준시(KST) 기준 'M/D(요일) HH:mm 출발 기준' 안내 텍스트 생성
 */
function formatKstBasisLabel(date: Date): string {
  const kstMs = date.getTime() + 9 * 60 * 60 * 1000;
  const kst = new Date(kstMs);
  const month = kst.getUTCMonth() + 1;
  const day = kst.getUTCDate();
  const weekdays = ["일", "월", "화", "수", "목", "금", "토"];
  const dow = weekdays[kst.getUTCDay()];
  const hh = String(kst.getUTCHours()).padStart(2, "0");
  const min = String(kst.getUTCMinutes()).padStart(2, "0");
  return `${month}/${day}(${dow}) ${hh}:${min} 출발 기준`;
}

/**
 * 과거 일시인 경우 동일한 요일·시간대의 미래 시점으로 7일 단위 보정 (T맵 타임머신 API는 현재 이후 시점만 지원)
 */
function ensureFuturePredictionDate(targetDate: Date): Date {
  const minFutureMs = Date.now() + 5 * 60 * 1000;
  let adjusted = new Date(targetDate.getTime());
  const oneWeekMs = 7 * 24 * 60 * 60 * 1000;
  while (adjusted.getTime() < minFutureMs) {
    adjusted = new Date(adjusted.getTime() + oneWeekMs);
  }
  return adjusted;
}

/**
 * T맵 타임머신 자동차 길 안내 API (/tmap/routes/prediction) 호출 헬퍼
 */
async function fetchTmapPredictionRoute(
  originPoint: ResolvedPoint,
  destPoint: ResolvedPoint,
  predictionTimeDate: Date,
  predictionType: "departure" | "arrival",
  appKey: string
) {
  const safeFutureDate = ensureFuturePredictionDate(predictionTimeDate);
  const predictionTimeStr = formatKstPredictionTime(safeFutureDate);

  const predictionUrl =
    "https://apis.openapi.sk.com/tmap/routes/prediction?version=1&reqCoordType=WGS84GEO&resCoordType=WGS84GEO&totalValue=2&format=json";

  const res = await fetch(predictionUrl, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      appKey,
    },
    body: JSON.stringify({
      routesInfo: {
        departure: {
          name: encodeURIComponent(originPoint.name || "출발지"),
          lon: String(originPoint.lon),
          lat: String(originPoint.lat),
        },
        destination: {
          name: encodeURIComponent(destPoint.name || "목적지"),
          lon: String(destPoint.lon),
          lat: String(destPoint.lat),
        },
        predictionType,
        predictionTime: predictionTimeStr,
        searchOption: "00", // 교통최적+추천
        tollgateCarType: "car",
        trafficInfo: "N",
      },
    }),
    cache: "no-store",
  });

  return { res, safeFutureDate, predictionTimeStr };
}

/**
 * T맵 출발날짜·시간 기준 예측 길찾기 API (POST /api/traffic)
 * - 강의 시작 30분 전 도착을 목표로, 해당 날짜 및 출발 시간대의 예측 교통정보를 반영하여 소요시간 산출
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const serverConfig = await getServerUserConfig();
    const originQuery = (body.origin || serverConfig.originAddress || DEFAULT_ORIGIN_ADDRESS).trim();
    const originOrg = (body.originOrganization || "").trim();
    const originAddr = (body.originOrgAddress || "").trim();
    const destQuery = (body.destination || "").trim();
    const preferredOrgName = (body.organization || "").trim();
    const fallbackAddress = (body.orgAddress || "").trim();
    const lectureStartDateTime = (body.lectureStartDateTime || "").trim();
    const departureDateTime = (body.departureDateTime || "").trim();
    const clientApiKey = (body.tmapApiKey || "").trim();
    const bufferRules: ArrivalBufferRule[] | undefined = body.bufferRules || serverConfig.arrivalBufferRules;

    const keyResolution = await resolveEffectiveServerKey("tmap", clientApiKey, req);
    const appKey = keyResolution.apiKey;

    if (!appKey || appKey === "your_tmap_api_key_here") {
      return NextResponse.json(
        {
          success: false,
          needsApiKey: true,
          trialExpired: Boolean(keyResolution.trialExpired),
          message:
            keyResolution.message ||
            "T맵 API 키(AppKey)가 설정되지 않았습니다.",
        },
        { status: 200 }
      );
    }

    if (!destQuery && !preferredOrgName && !fallbackAddress) {
      return NextResponse.json(
        {
          success: false,
          message: "목적지(기관명, 기관주소 또는 일정 제목)를 입력해 주세요.",
        },
        { status: 200 }
      );
    }

    // 1. 출발지 좌표 먼저 조회 (우리집 입력 시 기본 자택 주소로 자동 매핑)
    const rawOrigin = originAddr || originOrg || originQuery;
    const lookupOrigin =
      rawOrigin === "우리집" || !rawOrigin.trim()
        ? DEFAULT_ORIGIN_ADDRESS
        : rawOrigin;

    const originPoint = await resolveLocationWithTmap(
      lookupOrigin,
      appKey,
      originOrg || (isLikelyAddress(lookupOrigin) ? undefined : lookupOrigin),
      originAddr || (isLikelyAddress(lookupOrigin) ? lookupOrigin : undefined)
    );

    const originCoords =
      originPoint && !isNaN(Number(originPoint.lat)) && !isNaN(Number(originPoint.lon))
        ? { lat: Number(originPoint.lat), lon: Number(originPoint.lon) }
        : DEFAULT_HOME_COORDS;

    // 2. 목적지 좌표 조회 (지역명이 없는 경우 출발지/우리집 좌표와 가까운 순서로 기관 선택!)
    const destPoint = await resolveLocationWithTmap(
      fallbackAddress || preferredOrgName || destQuery,
      appKey,
      preferredOrgName,
      fallbackAddress || (isLikelyAddress(destQuery) ? destQuery : undefined),
      originCoords
    );

    if (!originPoint) {
      return NextResponse.json(
        {
          success: false,
          message: `출발지 위치('${originQuery}')를 T맵에서 찾을 수 없습니다.`,
        },
        { status: 200 }
      );
    }

    if (!destPoint) {
      return NextResponse.json(
        {
          success: false,
          message: `목적지 위치('${destQuery}')를 T맵에서 찾을 수 없습니다.`,
        },
        { status: 200 }
      );
    }

    // 2. 강의 시작 30분 전 도착 목표 시각 및 출발 기준 시각 산출
    let arrivalTargetDate: Date | null = null;
    if (lectureStartDateTime) {
      const parsedLecture = parseKstDate(lectureStartDateTime);
      if (parsedLecture) {
        arrivalTargetDate = new Date(parsedLecture.getTime() - 30 * 60 * 1000);
      }
    }

    // 동일 장소(이전 강의장소와 현재 강의장소가 같은 기관인 경우) 처리
    const isSamePlace =
      Math.abs(Number(originPoint.lat) - Number(destPoint.lat)) < 0.0008 &&
      Math.abs(Number(originPoint.lon) - Number(destPoint.lon)) < 0.0008;

    if (isSamePlace) {
      const samePlaceMinutes = 5;
      const computedDep = arrivalTargetDate
        ? new Date(arrivalTargetDate.getTime() - samePlaceMinutes * 60 * 1000)
        : null;
      const originLabel = originPoint.shortRegion
        ? `${originPoint.name}(${originPoint.shortRegion})`
        : originPoint.name;
      return NextResponse.json({
        success: true,
        travelMinutes: samePlaceMinutes,
        distanceKm: 0,
        tollFee: 0,
        originName: originPoint.name,
        originAddress: originPoint.address,
        destName: destPoint.name,
        destAddress: destPoint.address,
        departureTime: computedDep ? formatKstIsoString(computedDep) : undefined,
        arrivalTargetTime: arrivalTargetDate ? formatKstIsoString(arrivalTargetDate) : undefined,
        predictionBasisText: "동일 장소 연속 강의",
        routeSummary: `${originLabel} → ${originLabel} (동일 기관 이동 · 5분)`,
      });
    }

    let explicitDepartureDate: Date | null = null;
    if (departureDateTime) {
      const parsedDep = parseKstDate(departureDateTime);
      if (parsedDep) {
        explicitDepartureDate = parsedDep;
      }
    }

    let firstProps: any = null;
    let finalDepartureBasisDate: Date | null = null;

    // 3. T맵 타임머신 자동차 길 안내 API (/tmap/routes/prediction) 우선 호출 (출발 날짜·시간 기준 예측)
    const targetTimeForPrediction = arrivalTargetDate || explicitDepartureDate;
    if (targetTimeForPrediction) {
      try {
        // 1차 조회: 목표 도착 시간(강의 30분 전) 기준으로 타임머신 예측 호출
        const firstCall = await fetchTmapPredictionRoute(
          originPoint,
          destPoint,
          targetTimeForPrediction,
          "departure",
          appKey
        );

        if (firstCall.res.status === 401 || firstCall.res.status === 403) {
          return NextResponse.json(
            {
              success: false,
              needsApiKey: true,
              message: "T맵 API 키가 유효하지 않거나 상품 사용 신청이 완료되지 않았습니다.",
            },
            { status: 200 }
          );
        }

        if (firstCall.res.ok) {
          const firstData = await firstCall.res.json();
          const props1 = firstData?.features?.[0]?.properties;

          if (props1 && typeof props1.totalTime === "number") {
            firstProps = props1;

            if (arrivalTargetDate) {
              // T맵 응답의 departureTime / arrivalTime을 확인하여 실제 출발 시점(도착 목표 - 소요시간) 기준으로 정밀 보정
              const initialTravelSec = props1.totalTime;
              const estimatedDepDate = new Date(arrivalTargetDate.getTime() - initialTravelSec * 1000);
              finalDepartureBasisDate = estimatedDepDate;

              const respDepMs = props1.departureTime ? new Date(props1.departureTime).getTime() : NaN;
              const respArrMs = props1.arrivalTime ? new Date(props1.arrivalTime).getTime() : NaN;
              const queryMs = firstCall.safeFutureDate.getTime();

              // 만약 1차 호출이 도착시각(08:40)을 출발시각으로 삼아(08:40 출발 -> 09:12 도착) 계산되었다면,
              // 역산된 실제 출발시각(예: 08:06~08:10 출발)을 기준으로 2차 호출하여 출근길 정체를 정확히 반영!
              const wasEvaluatedAtArrivalTime =
                !isNaN(respDepMs) &&
                (!isNaN(respArrMs)
                  ? Math.abs(respDepMs - queryMs) < Math.abs(respArrMs - queryMs)
                  : Math.abs(respDepMs - queryMs) < 5 * 60 * 1000);

              if (wasEvaluatedAtArrivalTime) {
                const secondCall = await fetchTmapPredictionRoute(
                  originPoint,
                  destPoint,
                  estimatedDepDate,
                  "departure",
                  appKey
                );
                if (secondCall.res.ok) {
                  const secondData = await secondCall.res.json();
                  const props2 = secondData?.features?.[0]?.properties;
                  if (props2 && typeof props2.totalTime === "number") {
                    firstProps = props2;
                    finalDepartureBasisDate = new Date(
                      arrivalTargetDate.getTime() - props2.totalTime * 1000
                    );
                  }
                }
              }
            } else if (explicitDepartureDate) {
              finalDepartureBasisDate = explicitDepartureDate;
            }
          }
        }
      } catch (predErr) {
        console.warn("T맵 타임머신 예측 호출 실패, 일반 경로 탐색으로 폴백합니다:", predErr);
      }
    }

    // 4. 폴백: 타임머신 예측 응답이 없을 경우 일반 경로안내 API (/tmap/routes) 호출
    if (!firstProps || typeof firstProps.totalTime !== "number") {
      const routeUrl = "https://apis.openapi.sk.com/tmap/routes?version=1&format=json";
      const routeRes = await fetch(routeUrl, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          appKey,
        },
        body: JSON.stringify({
          startX: originPoint.lon,
          startY: originPoint.lat,
          endX: destPoint.lon,
          endY: destPoint.lat,
          reqCoordType: "WGS84GEO",
          resCoordType: "WGS84GEO",
          searchOption: "0", // 교통최적+추천
          trafficInfo: "Y",
        }),
        cache: "no-store",
      });

      if (routeRes.status === 401 || routeRes.status === 403) {
        return NextResponse.json(
          {
            success: false,
            needsApiKey: true,
            message: "T맵 API 키가 유효하지 않거나 상품 사용 신청이 완료되지 않았습니다.",
          },
          { status: 200 }
        );
      }

      if (!routeRes.ok) {
        const errText = await routeRes.text();
        return NextResponse.json(
          {
            success: false,
            message: `T맵 경로 탐색 실패 (${routeRes.status}): ${errText.substring(0, 120)}`,
          },
          { status: 200 }
        );
      }

      const routeData = await routeRes.json();
      firstProps = routeData?.features?.[0]?.properties;
    }

    if (!firstProps || typeof firstProps.totalTime !== "number") {
      return NextResponse.json(
        {
          success: false,
          message: "T맵 경로 데이터에서 소요시간을 추출할 수 없습니다.",
        },
        { status: 200 }
      );
    }

    // 초 단위를 분 단위로 변환 (올림 처리하여 여유 확보)
    const travelMinutes = Math.max(1, Math.ceil(firstProps.totalTime / 60));
    const distanceKm = Math.round(((firstProps.totalDistance || 0) / 1000) * 10) / 10;
    const tollFee = firstProps.totalFare || 0;

    // 이동 소요시간 구간별 도착 여유시간(분) 산출 (예: 10분 미만 20분 전, 84분 소요 시 50분 전 등)
    const arrivalBufferMinutes = getArrivalBufferMinutes(travelMinutes, bufferRules);

    // 강의 시작 N분 전 실제 도착 목표 시간 산출
    let dynamicArrivalTargetDate: Date | null = null;
    if (lectureStartDateTime) {
      const parsedLecture = parseKstDate(lectureStartDateTime);
      if (parsedLecture) {
        dynamicArrivalTargetDate = new Date(parsedLecture.getTime() - arrivalBufferMinutes * 60 * 1000);
      }
    }

    // 최종 권장 출발 시각 (목표 도착 시간 - 예측 소요시간)
    const computedDepartureDate = dynamicArrivalTargetDate
      ? new Date(dynamicArrivalTargetDate.getTime() - travelMinutes * 60 * 1000)
      : finalDepartureBasisDate;

    const basisLabel = computedDepartureDate ? formatKstBasisLabel(computedDepartureDate) : "";

    // 출발지가 자택(기본 주소, 성호아파트 등)인 경우 사용자가 한눈에 알아볼 수 있도록 '우리집'으로 표기
    const isFromHome =
      !originOrg &&
      (!originAddr ||
        originQuery === DEFAULT_ORIGIN_ADDRESS ||
        originQuery === "우리집" ||
        originPoint.name.includes("성호") ||
        originPoint.address.includes("성호") ||
        originPoint.name.includes("성호1차"));

    const originSimpleRegion = extractSimpleRegion(originPoint.shortRegion || originPoint.address);
    const originLabel = isFromHome
      ? "우리집"
      : originSimpleRegion
      ? `${originPoint.name}(${originSimpleRegion})`
      : originPoint.name;

    // 목적지 라벨: 기관명(학교/센터 등) 뒤에 T맵이 파악한 간단한 지역명(예: "화성시", "수원시") 표기
    const destSimpleRegion = extractSimpleRegion(destPoint.shortRegion || destPoint.address);
    const destBaseName = (preferredOrgName || destPoint.name || "").replace(/\s*\([^)]*\)/g, "").trim();
    const destLabel = destSimpleRegion && !destBaseName.includes(`(${destSimpleRegion})`)
      ? `${destBaseName}(${destSimpleRegion})`
      : destBaseName || destPoint.name;

    return NextResponse.json({
      success: true,
      travelMinutes,
      arrivalBufferMinutes,
      distanceKm,
      tollFee,
      originName: originPoint.name,
      originAddress: originPoint.address,
      originRegion: originSimpleRegion,
      destName: destPoint.name,
      destAddress: destPoint.address,
      destRegion: destSimpleRegion,
      departureTime: computedDepartureDate ? formatKstIsoString(computedDepartureDate) : undefined,
      arrivalTargetTime: dynamicArrivalTargetDate ? formatKstIsoString(dynamicArrivalTargetDate) : undefined,
      predictionBasisText: basisLabel,
      routeSummary: `${originLabel} → ${destLabel}`,
    });
  } catch (err: any) {
    if (err?.message === "TMAP_AUTH_ERROR") {
      return NextResponse.json(
        {
          success: false,
          needsApiKey: true,
          message: "T맵 API 인증 실패(401/403): 유효한 SK Open API AppKey를 확인해 주세요.",
        },
        { status: 200 }
      );
    }
    return NextResponse.json(
      {
        success: false,
        message: "T맵 경로 계산 중 오류가 발생했습니다: " + (err?.message || String(err)),
      },
      { status: 500 }
    );
  }
}
