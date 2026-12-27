# 탐색 화면 설계

## 상용 서비스에서 참고한 사용 흐름

| 참고 서비스 | 확인한 기능 | 이 프로젝트에 적용한 방식 |
| --- | --- | --- |
| [토스증권 주식 골라보기](https://www.tossinvest.com/screener/) | 시장·산업·배당 등 여러 조건으로 탐색 | 기준일 임박 조건을 상단에 배치하고 기업조회에도 수익률과 일정 필터를 추가했다. |
| [TradingView 사용자 지정 스크리너](https://www.tradingview.com/support/solutions/43000718804-how-to-create-save-and-update-a-custom-screen/) | 필터와 정렬을 포함한 화면 설정 저장 | 결과 목록 대신 검색 조건을 보관한다. 다시 열 때 현재 시세와 공시로 계산한다. |
| [Morningstar 종목 비교](https://www.morningstar.com/help-center/compare/compare-securities) | 동일 지표로 여러 투자 대상을 나란히 비교 | 휴대전화 폭을 고려해 3개 종목으로 제한했다. 수익률은 막대와 숫자로 표시하고 종목마다 시세·실적 기준일을 적었다. |
| [Stock Events 배당 추적기](https://stockevents.app/kr/dividend-tracker) | 보유 자산별 배당금과 다가오는 일정 확인 | 관심 종목의 기준일과 지급 예정일을 분리했다. 수량을 입력하면 공시 금액으로 세전 금액을 계산한다. |

## 화면과 데이터 처리

- [조회 함수](../src/lib/api.ts)는 HTTP 응답을 읽는다. [useMarket](../src/useMarket.ts)은 페이지가 보일 때 주기적으로 상태를 확인하고 변경분을 병합한다. 검색과 비교표는 이미 받은 같은 데이터를 사용한다.
- [검색과 필터 규칙](../src/lib/domain.ts)을 목록과 상세 필터의 건수 계산에 함께 사용한다. [내 조건](../src/StudyTools.tsx)은 과거 결과나 가격을 따로 저장하지 않는다.
- [비교표](../src/CompareDialog.tsx)는 종목코드를 현재 데이터에 다시 연결한다. 한 번의 배당액과 1년간 누적 배당액을 구분하고, 미확정 금액을 0으로 대체하지 않는다.
- [캘린더](../src/Calendar.tsx)는 한 번의 순회로 날짜별 건수와 가장 가까운 일정을 계산한다. 일정은 50개씩 표시한다.
- [기업조회](../server/classic/ui.js)는 기존 카드와 팝업을 유지한다. 한국 날짜를 서버에서 받아 기기의 시간대에 따라 남은 날짜가 달라지지 않게 했다.

## 검증

로컬 서버가 동작하고 종목과 배당 정보가 수집된 상태에서 `node tests/explore.mjs`를 실행한다. 조건 복원, 수량 계산, 종목 추가와 해제, 관심 일정, 기업조회 복합 검색과 화면 폭별 표시를 확인한다. `ARTIFACTS`로 화면을 저장할 폴더를 지정할 수 있다.
