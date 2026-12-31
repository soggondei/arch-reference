# 업무대장 대지·건축물대장 조회

업무대장에 연결된 기기에서 /work-register?tab=site 를 연다. 의뢰 기본정보에서도 소재지 입력 시 자동으로 조회한다. 기존 소재지는 조회 버튼으로 다시 확인한다. 도로명 검색은 카카오 우편번호 서비스를 선택해서 사용한다. 복수 지번이 연결된 도로명은 대표 필지를 직접 확인한다.

## 조회 자료

- 법정동은 [행정안전부 행정표준코드](https://www.code.go.kr/stdcode/regCodeL.do) 2026-12-28 전체자료 중 현존 코드와 명칭만 사용한다. [공공데이터포털 이용 조건](https://www.data.go.kr/data/15077871/openapi.do)을 참고한다. 필지번호는 검색 후보이며 일치하는 원자료를 받기 전까지 실제 필지로 간주하지 않는다.
- 서울은 [서울시 S-Map](https://smap.seoul.go.kr/smap/landinfo.do)의 부동산 종합정보를 우선 조회한다. 표제부와 층별 내역은 필지 고유번호를 비교해서 가져온다.
- 서울 이외 지역과 서울시 자료 누락 시 [국토교통부 토지이음](https://www.eum.go.kr/) 공개 열람 및 [국토교통부 건축HUB](https://www.data.go.kr/data/15134735/openapi.do)를 사용한다. 대장 API의 표제부와 층별개요에는 기존 서버 변수 DATA_GO_KR_SERVICE_KEY와 서비스 이용 승인이 필요하다. 인증키를 클라이언트에 노출하거나 저장소에 넣지 않는다.
- 토지이음과 S-Map의 공개 열람 형식은 변경될 수 있다. 필지 식별이 불확실하면 해당 자료는 사용하지 않는다. 누락 시 원문을 확인한다. 표제부와 층별개요의 합계 차이는 확인용이며 해당 층의 법적 산입 여부를 자동 판정하지 않는다.
- 서버는 소유자 정보를 응답, 로그, 메모에 담지 않는다. 조회만으로 의뢰나 업무 기록을 저장하지 않는다. 용도변경 검토표에서 필지를 확인하고 명시적으로 추가한 기록만 기존 메모 뒤에 남긴다.

## 코드 갱신

행정표준코드관리시스템에서 최신 법정동코드 전체자료를 내려받고 압축을 푼다. 원본 TXT에 대해 `node scripts/update-legal-dong.mjs "원본 TXT 경로"`를 실행한다. 화면, API 주석, 이 문서의 기준일을 갱신한다. `node --experimental-strip-types --test tests/korea-lots.test.mjs tests/seoul-lot.test.mjs tests/site-*.test.mjs tests/hub-ledger.test.mjs`로 확인한다. 실주소 조회 응답을 테스트 파일에 넣지 않는다.
