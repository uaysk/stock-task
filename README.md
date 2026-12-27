# 배당로그 · 기업조회

국내 상장사의 시세, 분기·연간 실적, 배당기준일과 세전 주당배당금을 조회한다. Flask 조회 서버와 병렬 수집기가 SQLite를 공유하고 두 화면이 같은 API를 사용한다. 빈 데이터베이스로 시작해 수집이 끝난 종목부터 표시한다.

| 화면 | 운영 사이트 | 로컬 실행 |
| --- | --- | --- |
| 배당로그 · 종목 필터와 배당 캘린더 | [배당로그](https://task-hj.uaysk.com/) | [기본 화면](http://127.0.0.1:8381/) |
| 기업조회 · 카드와 분기별 그래프 | [기업조회](https://task-hj2.uaysk.com/) | [기업 카드](http://127.0.0.1:8381/classic) |

[탐색과 비교](#탐색과-비교) · [OpenDART API 키 교체](#opendart-api-키-교체) · [설치](#빠른-시작) · [Kubernetes](#kubernetes-설치)

## 탐색과 비교

| 종목 비교 | 배당금 계산기 | 배당 캘린더 |
| --- | --- | --- |
| <img src="docs/screenshots/compare-small.png" width="265" alt="세 종목의 수익률과 재무 지표 비교"> | <img src="docs/screenshots/payout.png" width="265" alt="주식 수와 기준일을 적용한 세전 금액 계산"> | <img src="docs/screenshots/next-calendar.png" width="265" alt="가장 가까운 배당기준일과 해당 종목"> |

1. **30일 내 기준일**을 누르면 한국 날짜로 오늘부터 29일 뒤까지 조회한다. 한 종목에 해당 기간의 기준일이 여러 개라면 가장 가까운 날짜부터 보여준다.
2. **내 조건**에서 이름을 입력하면 검색어, 필터, 정렬, 배당·재무 보기를 최대 12개까지 저장한다. 같은 이름으로 덮어쓰거나 삭제할 수 있다. 30일 조건을 불러오면 그날부터 다시 계산한다.
3. **종목 비교**에서 현재 목록이나 관심 종목을 고른다. 검색창에서는 다른 종목을 찾을 수 있다. 두 종목을 고르면 비교표가 열리고 한 종목을 더 넣을 수 있다. 종목명을 눌러 상세 화면을 연다.
4. **종목 상세 → 배당 → 배당금 계산기**에서 최근 1년 합계 또는 금액이 확인된 기준일을 고르고 주식 수를 입력한다. 같은 수량을 각 기준일에 보유했다고 가정한 세전 금액이다. 실제 지급액과 다를 수 있다.
5. **배당 캘린더**에서 기준일과 지급 예정일을 전환한다. **관심 종목만**과 **가장 가까운 일정**을 함께 사용하면 검색 범위 안에서 오늘 이후 첫 일정으로 이동한다.

검색 조건과 비교할 종목 코드는 현재 브라우저에 저장한다. 계산기에 입력한 수량은 저장하거나 서버에 보내지 않는다. 금액이 아직 정해지지 않은 일정은 **미정**, 확인할 자료가 없는 값은 **–**로 구분한다.

[기업조회](https://task-hj2.uaysk.com/)에서는 `ㅅㅅㅈㅈ 코스피 005930`처럼 초성, 시장, 코드 등을 조합할 수 있다. **30일 내 기준일**과 **배당수익률 3% 이상**을 함께 적용할 수 있다. 수익률 조건은 서버가 최근 365일 자료로 산출한 값이 있는 종목에 적용하며, 개인 재무 수정값은 제외한다.

구성과 참고 자료는 [탐색 화면 설계](docs/exploration.md)에 정리했다.

## 빠른 시작

```sh
git clone https://github.com/uaysk/stock-task.git
cd stock-task
```

아래의 실행 방식 중 하나를 선택한다. OpenDART를 사용하려면 실행 전에 [API 키를 설정](#opendart-api-키-설정)한다. 키가 없어도 KIND에서 공시 원문을 수집한다. 최초 실행 시 수집 상태는 [상태 API](http://127.0.0.1:8381/api/status)에서 볼 수 있다.

### Docker Compose

Docker Engine과 Docker Compose v2를 준비한다. [Dockerfile](Dockerfile)에서 프런트엔드와 Python 서버를 빌드하고 [compose.yaml](compose.yaml)에서 웹과 수집기를 각각 실행한다.

```sh
docker compose up --build -d --wait
docker compose ps
docker compose logs -f collector
```

로그를 닫을 때는 Ctrl+C를 누른다. `docker compose down`으로 중지하면 DB는 `market` 볼륨에 남는다. 서비스 포트는 127.0.0.1에서만 열린다. 이미지 자체만 빌드할 때는 `docker build -t stock-task:local .`을 사용한다.

### 컨테이너 없이 실행

Linux, Python 3.13과 venv, Node.js 24와 npm을 사용한다. Windows에서는 WSL2에서 실행한다. 프로젝트 루트에서 다음 명령을 실행한다.

```sh
python3.13 -m venv .venv
.venv/bin/python -m pip install --only-binary=:all: -r requirements.txt
npm ci --ignore-scripts
npm run build
.venv/bin/python scripts/run_local.py
```

[로컬 실행기](scripts/run_local.py)가 웹과 수집기를 함께 시작한다. Ctrl+C로 두 프로세스를 종료한다. 기본 DB 경로는 `data/market.sqlite3`이며 `STOCK_DATA`로 바꿀 수 있다. 이후에는 마지막 명령으로 다시 실행한다. 프런트엔드를 변경했다면 먼저 `npm run build`를 실행한다. 개발용 `npm run dev`는 Vite에서 API를 8381 포트로 전달한다.

### OpenDART API 키 설정

#### 1. 인증키 발급

금융감독원 [OpenDART 인증키 신청](https://opendart.fss.or.kr/uss/umt/EgovMberInsertView.do)에서 신청을 완료한다. 이미 발급받았다면 [OpenDART](https://opendart.fss.or.kr/)에 로그인한 뒤 **인증키 신청/관리 → 인증키 관리**에서 40자리 인증키를 확인한다.

#### 2. 프로젝트 루트에 `.env` 작성

`compose.yaml`과 같은 디렉터리에서 다음 명령을 실행한다. `.env`가 없을 때만 파일을 만들고, 화면에서 교체한 API 키를 암호화할 `STOCK_KEYRING`을 OpenSSL로 생성한다.

```sh
if [ ! -e .env ]; then
  (umask 077 && key=$(openssl rand -base64 32) && printf 'OPENDART_API=\nSTOCK_KEYRING=%s\n' "$(printf '%s' "$key" | tr '+/' '-_')" > .env)
fi
```

편집기로 `.env`를 열고 아래 예시의 꺾쇠괄호 부분을 실제 값으로 바꾼다. 위 명령으로 파일을 만들었다면 **`OPENDART_API=` 뒤에 인증키만 입력**한다.

```dotenv
OPENDART_API=<OpenDART에서 발급받은 40자리 인증키>
STOCK_KEYRING=<OpenSSL로 생성한 암호화 키>
```

[.env.example](.env.example)처럼 따옴표 없이 한 줄에 한 항목씩 저장한다. 기존 파일에 `STOCK_KEYRING`이 없다면 `openssl rand -base64 32 | tr '+/' '-_'`의 출력값을 사용한다. 이미 사용 중인 암호화 키를 바꾸면 DB에 저장한 API 키를 읽을 수 없으므로 그대로 보관한다. 실제 키를 담은 `.env`는 커밋하지 않는다.

#### 3. 적용 및 연결 확인

처음 실행할 때는 위의 빠른 시작 절차를 따른다. 이미 실행 중이라면 다음과 같이 적용한다.

- **Docker Compose**에서는 프로젝트 루트에서 `docker compose up -d`를 실행한다.
- **로컬 실행기**는 Ctrl+C로 종료한 뒤 `.venv/bin/python scripts/run_local.py`로 다시 시작한다.
- **Kubernetes**에서는 [설치 절차](#kubernetes-설치)에 따라 두 값을 `stock-task-credentials` Secret으로 전달한다.

[배당로그](http://127.0.0.1:8381/) 상단의 수집 표시를 눌러 첫 조회 후 OpenDART 확인 시각을 확인한다. **OpenDART 미연결**이 표시되면 `.env` 위치와 `OPENDART_API` 값을 확인한다. 같은 이름의 셸 환경 변수가 설정되어 있으면 그 값이 파일보다 우선한다.

화면에서 이미 키를 교체했다면 DB에 저장된 키가 우선한다. 이때는 [OpenDART API 키 교체](#opendart-api-키-교체)에서 새 키만 입력한다.

[Kubernetes 설치](#kubernetes-설치) · [조회 API](#api) · [검증](#검증)

## 사용 방법

- `/` 또는 `Ctrl/⌘ K`로 검색창을 선택한다. 종목명, 초성, 종목코드, 시장, 업종, 주요 제품 및 개인 메모를 검색한다. 공백으로 나눈 검색어는 모두 일치해야 한다.
- 시장·업종·배당수익률·배당기준일과 상세 필터를 조합할 수 있다. 조건이 일치하는 종목 수를 미리 확인하고 적용한다. 표 제목을 누르면 정렬 방향이 바뀐다.
- 기본 목록은 최근 공시된 배당기준일을 기준으로 한다. 기간 또는 배당 구분을 지정하면 이에 맞는 가장 최근 건을 고른 뒤 해당 건의 주당배당금에 금액 조건을 적용한다. 최근 1년 배당수익률의 산정 기간은 바뀌지 않는다.
- 종목을 누르면 배당 이력과 원문 링크, 분기·연간 재무제표, 기업 정보, 차트, 내 메모가 열린다. 배당 캘린더는 기준일과 지급 예정일을 구분한다.
- 관심 종목·투자의견·특이사항·메모는 해당 주소의 브라우저 저장소에만 남는다. 기기 간 동기화되지 않는다. CSV에는 필터를 통과한 전체 종목의 공개 정보만 포함한다.
- 상단의 수집 표시 또는 하단의 ‘출처와 산출 기준’을 누르면 원천별 처리 상태와 갱신 시각, 원문 확인 건수, 예상 소요시간과 재시도 시각을 볼 수 있다. 시각 기준은 한국 표준시다.

## OpenDART API 키 교체

**두 사이트는 하나의 공시 수집용 키를 공유한다. 누구나 새 키만으로 교체할 수 있다.** 한쪽에서 교체하면 다음 공시 요청부터 두 사이트에 적용된다. 이미 전송된 요청은 기존 키로 마무리된다. 서버를 재시작할 필요는 없다.

[설정 방법](#opendart-api-키-설정)에 따라 수집기에 `STOCK_KEYRING`을 설정한다. `OPENDART_API`를 비워 두고 화면에서 첫 키를 등록할 수도 있다. 등록 전에는 KIND로 공시를 수집한다.

| 배당로그 | 기업조회 |
| --- | --- |
| <img src="docs/screenshots/dashboard.png" width="300" alt="배당로그 종목 탐색 화면의 상단 검색창 오른쪽 API 키 버튼"> | <img src="docs/screenshots/classic.png" width="300" alt="기업조회 삼성전자 카드 위 배당과 설정 사이의 API 키 버튼"> |
| 검색창 오른쪽 **API 키**를 누른다. | 배당 버튼 옆 **API 키**를 누른다. |
| <img src="docs/screenshots/dashboard-key.png" width="300" alt="배당로그의 새 API 키 등록 창"> | <img src="docs/screenshots/classic-key.png" width="300" alt="기업조회의 새 API 키 등록 창"> |

1. **새 API 키**에 영문과 숫자로 구성된 40자리 키를 입력하고 **확인 후 교체**를 누른다.
2. 수집기가 새 키로 OpenDART에 최근 7일간의 거래소 공시를 조회한다. 정상 응답이나 조회 결과 없음이 확인되면 키를 암호화해 저장한다.
3. **두 사이트에 새 키를 적용했어요**라는 메시지를 확인한다. 조회나 저장에 실패하면 기존 키를 유지한다. 인증 오류가 발생하면 발급 상태와 서버의 허용 IP를 확인한다.

배당로그의 **데이터 수집 현황**과 기업조회의 **데이터 관리**에서도 **OpenDART API 키 변경**을 누르면 같은 창이 열린다. 입력값은 전송하거나 창을 닫으면 지워진다. 화면에는 저장된 키가 표시되지 않는다.

## 기업조회와 OpenDART

- `server/classic/`에는 원본 스타일, 검색, 의견 탭, 정렬, 카드, 그래프, 표, 편집·배당 팝업이 들어 있다. 종목과 배당은 공통 목록에서 받는다. 화면에 표시할 재무 자료는 최대 100개씩 요청하고 화면 근처의 차트만 그린다. 탭이 보이면 10초마다 변경 여부를 확인한다. 상장사 배당 예정일은 서버에 있는 기준일만 표시한다.
- 기업조회 화면의 ⚙️ 데이터 관리에서 수집 진행률과 예상 시간을 볼 수 있다. 수정과 삭제는 브라우저에만 적용된다. 백업도 개인 변경분만 포함하며 초기화하면 서버 값으로 돌아온다.
- 수집기가 OpenDART에 자동으로 연결된다. [공시검색](https://opendart.fss.or.kr/guide/detail.do?apiGrpCd=DS001&apiId=2019001)으로 거래소 공시를 검색하고 [공시서류 원본](https://opendart.fss.or.kr/guide/detail.do?apiGrpCd=DS001&apiId=2019003)에서 현금·현물배당결정과 기준일 공시를 읽는다. 하루 한 번 최근 30일을 확인하고 30분마다 오늘부터 이틀 전까지 다시 확인한다. 아직 처리하지 않은 과거 접수일도 공시가 많은 날부터 조회한다. 원문 작업자 4개가 OpenDART 요청 사이에 최소 0.2초 간격을 공유한다. KIND는 공시 목록을 공급하고, OpenDART로 확인할 수 없는 공시의 원문을 보완한다. 두 사이트에 같은 결과를 반영한다.
- 거래소 접수번호와 OpenDART 접수번호의 일자와 일련번호를 대조하고, 기업과 공시 종류까지 맞을 때만 같은 공시로 처리한다. 같은 접수 건에 먼저 들어온 확인 결과를 보존한다. KIND의 공시 목록에 아직 없는 최신 OpenDART 자료는 먼저 표시하고, 목록 갱신 후 다시 대조한다. 통합 진행률은 목록의 접수 건별로 한 번만 집계한다.
- 조회가 끝난 접수일에서 빠진 원문, 미확정 금액·기준일과 매칭이 불확실한 자료는 SQLite의 `kind_fallback`에 기록한다. OpenDART 장애 시 KIND에서 미처리 원문 전체를 처리하고 30분 뒤 다시 OpenDART 연결을 시도한다. 페이지 조회 도중 중단된 작업은 재시작 후 미처리 접수 건부터 확인한다.
- 초기 키는 수집기 환경 변수 `OPENDART_API`에서 읽는다. 교체한 키는 `STOCK_KEYRING`으로 암호화해 SQLite에 보관하고 재시작 후에도 유지한다. DB와 암호화 키는 따로 백업한다. 로컬 파일이나 Kubernetes Secret은 화면에서 교체해도 변경되지 않는다.
- 두 값은 수집기에만 전달한다. 웹은 수집기와 공유하는 소켓을 통해 교체를 요청한다. 공개 배포 시 허용할 HTTPS 호스트는 `STOCK_PUBLIC_HOST`와 `STOCK_CLASSIC_HOST`에 설정한다. 로컬 실행 모드에서는 8381 포트의 루프백 주소도 지원한다.

## 데이터와 갱신

| 항목 | 원천 | 갱신 정책 |
| --- | --- | --- |
| 시세·시가총액·거래량·지수 | [네이버페이 증권](https://stock.naver.com/)의 공개 응답 | 평일 08~17시 시세 10분, 지수 2분 간격. 그 외 3시간 간격. 재기동 시 마지막 확인이 10분 이상 전이면 다시 조회 |
| 상장사·업종·주요 제품 | [KRX 상장법인 목록](https://kind.krx.co.kr/corpgeneral/corpList.do?method=loadInitPage) | 매일 |
| 배당 결정·기준일 공시 | [한국거래소 KIND](https://kind.krx.co.kr/disclosure/details.do?method=searchDetailsMain) | 공시 목록은 평일 08~17시 30분 간격, 그 외 2시간 간격. OpenDART 원문 미확인 건을 별도 작업자 3개로 보완 |
| 월별 배당 이력 | [배당수첩](https://stock.moneydog.co.kr/calendar) | 최초 25개월, 이후 최근 6개월을 매일 갱신 |
| 예정 배당기준일 | [World Money Roadmap](https://worldmoneyroadmap.com/ko/korea-dividends/) | 6시간마다 |
| 손익계산서·재무상태표 | [금융감독원 OpenDART 일괄 다운로드](https://opendart.fss.or.kr/disclosureinfo/fnltt/dwld/main.do) | 6시간마다 목록 확인, 변경된 보고서만 내려받음 |

운영 수집기의 OpenDART 인증 정보는 배포 전 Secret으로 준비한다. 공개 응답의 구조와 제공사 요청 제한에 의존하며 시세는 지연될 수 있다. 공급처가 실패하면 마지막 정상 자료를 유지한다. KIND 요청 제한은 영속 볼륨에 기록해 재시작해도 대기한다. 회복 시 기존 접수번호 대기열을 이어 처리한다. 통합 예상 시간은 최근 처리 속도와 KIND 보완 대기열을 반영한다. 초기 저장 자료의 일괄 반영 직후에는 충분한 관측 구간이 확보될 때까지 추산을 보류한다. 제한이 반복되거나 정정 공시가 새로 들어오면 완료 시각이 달라진다.

### 산출 기준

- 같은 종목·기준일의 금액은 OpenDART 또는 KIND에서 확인한 공시 원문을 우선하고, 확인 전에는 보조 자료를 사용한다. 같은 공시의 정정본은 최신 문서 기준으로 처리한다. 자회사 공시를 지주사에 합산하지 않는다.
- 보통주와 우선주의 배당은 각각 확인한다. 우선주 종류를 특정할 수 없으면 금액을 추정하지 않는다. ‘미정’은 기준일만 확인된 건, ‘–’는 확인 자료가 없는 항목이다. 빈칸을 무배당으로 해석하면 안 된다.
- 최근 365일 동안 기준일이 지난 주당 현금배당 합계를 표시 주가로 나눈 값을 배당수익률로 쓴다. 수집 중에는 누락될 수 있고 액면분할 등은 따로 보정하지 않는다. 공시에 기재된 회차별 시가배당률은 상세 내역에서 확인한다.
- 연결 기준을 우선하고 없을 때는 별도 기준을 쓴다. 4분기는 같은 회계 기준의 3분기 누적액을 연간 실적에서 차감한다. 실제로 확인된 최근 20개 분기와 5개 연도를 표시한다.
- PER은 기업 전체 시가총액을 최근 연속 4분기 순이익으로 나누고, PBR은 최근 분기 자본총계로 나눈다. ROE의 분모는 최근과 전년 같은 분기 자본총계의 평균이다. 전년 연간 대비 누적 순이익은 해당 연도 누적 순이익을 직전 연간 순이익으로 나눈다. 상장주식수는 해당 종목의 시가총액과 주가에서 정수로 확인되는 현재 수량을 표시한다.
- 자격과 실제 지급 금액은 상세 화면의 원문과 정정 공시에서 확인할 수 있다.

## API

| 경로 | 반환 내용 |
| --- | --- |
| `GET /healthz` | 웹과 SQLite 읽기 가능 여부 |
| `GET /api/status` | 작업별 진행량, 수집기 동작 시각, 재시도·예상 시간, 자료 버전 |
| `POST /api/opendart/rotate` | `{"new":"<40자리 인증키>"}`로 공시 조회에 성공하면 공용 키를 교체한다. 응답에는 처리 결과만 포함 |
| `GET /api/market` | 종목·지수·배당 목록. `X-Market-Revision`과 `ETag` 헤더 제공 |
| `GET /api/market?since=<revision>` | 공시·지수 변경분. 기준 시세·기업·재무·달력이나 한국 날짜가 바뀌면 전체 목록 반환 |
| `GET /api/classic/accounts?codes=005930,000660` | 원본 화면에 사용할 분기·연간 실적 |
| `GET /api/stocks/<code>` | 기업 정보·재무제표와 배당 상세 |
| `GET /api/stocks/<code>/chart` | 최근 30거래일의 날짜·종가 |

활성 탭은 8초마다 상태를 확인한다. 변경분 응답에는 `partial: true`가 포함된다. 해당 코드의 행만 기존 순서에 맞춰 교체하고, 새 지수가 있으면 지수도 교체한다. 변경이 없으면 목록을 다시 받지 않는다. 전체 응답은 기존 목록을 새 목록으로 대체한다.

## Kubernetes 설치

[저장소 매니페스트](deploy/k8s/storage.yaml)는 `stock-task` 네임스페이스와 2Gi RWO PVC를 만든다. [애플리케이션 매니페스트](deploy/k8s/application.yaml)는 ClusterIP Service와 Deployment를 만든다. 웹·수집 컨테이너가 같은 Pod에서 `/data` 볼륨과 내부 통신용 `/tmp`를 공유한다.

1. 기본 StorageClass가 없는 클러스터에서는 PVC에 `storageClassName`을 지정한다.
2. 기본 이미지 `stock-task:local`을 빌드하고 노드에 로드한다. 예를 들어 로컬 kind 클러스터에서는 `docker build -t stock-task:local .` 다음에 `kind load docker-image stock-task:local`을 실행한다. 원격 클러스터에서는 접근 가능한 레지스트리에 푸시한 뒤 매니페스트의 `image: &image` 한 곳을 해당 이미지로 바꾼다. 비공개 레지스트리라면 `imagePullSecrets`도 설정한다.
3. 외부에 공개할 때는 매니페스트의 예시 도메인 두 개를 실제 호스트명으로 바꾸고, HTTPS Ingress 또는 프록시에서 원래 Host를 유지해 두 주소를 `stock-task` 서비스 80번 포트로 연결한다.

```sh
kubectl apply -f deploy/k8s/storage.yaml
# OpenDART를 쓰는 경우에만 두 항목이 들어 있는 .env로 최초 1회 생성한다.
if [ -f .env ]; then
  kubectl -n stock-task create secret generic stock-task-credentials --from-env-file=.env
fi
kubectl apply -f deploy/k8s/application.yaml
kubectl -n stock-task rollout status deployment/stock-task
kubectl -n stock-task get pods,svc,pvc
kubectl -n stock-task logs deployment/stock-task -c collector --tail=60
kubectl -n stock-task port-forward service/stock-task 8381:80
```

포트 포워딩으로 위 로컬 주소에서 두 화면을 확인한다. Kubernetes에서 키 교체는 설정된 HTTPS 호스트를 통해 사용한다. 이후 업데이트는 이미지를 변경한 다음 `kubectl apply -f deploy/k8s/application.yaml`을 실행한다. 롤링 교체 중에는 같은 노드에 새 Pod를 배치하고 파일 잠금으로 중복 수집을 방지한다. 문제가 생기면 `kubectl -n stock-task rollout undo deployment/stock-task`로 이전 리비전에 복귀한다.

## 보안 설정

공개 배포에서는 `STOCK_PUBLIC_HOST`와 `STOCK_CLASSIC_HOST`에 각각 HTTPS 도메인 이름만 지정하고, 프록시가 원래 Host 헤더를 전달하도록 설정한다. 웹은 지정한 호스트와 로컬 주소에서만 화면과 API를 제공한다. Kubernetes 상태 확인용 `/healthz`는 Pod IP로도 응답한다.

키 교체는 운영에서 지정한 두 HTTPS 주소, `STOCK_LOCAL=1`인 로컬 실행에서는 `http://127.0.0.1:8381`과 `http://localhost:8381`에서만 허용한다. 운영에서는 로컬 모드를 켜지 않는다. 공개 방문자 누구나 유효한 새 키로 두 사이트의 공용 키를 바꿀 수 있다. 교체 권한을 제한하려면 프록시에서 `POST /api/opendart/rotate`에 관리자 인증을 추가한다.

[보안 점검 기록과 검증 범위](docs/security-review.md)

## 검증

```sh
.venv/bin/python -m unittest discover -s tests -v
npm test
npx playwright install chromium
node tests/rotation.mjs
npm run test:ui
node tests/classic.mjs
node tests/explore.mjs
node tests/live.mjs
```

`test:ui`는 수집된 자료가 있는 서버에서 실행한다. `TEST_URL`을 지정하면 해당 주소를 사용한다. `tests/live.mjs`는 분기별 우선주 공시 이력이 있는 `TEST_DB` 또는 로컬 DB의 임시 사본으로 변경분 반영을 확인한다. 측정 방법과 전후 결과는 [성능 기록](docs/performance.md)에 정리했다.
