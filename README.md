# 부산 트윈 — AI 공동 창업 디지털 트윈

AI가 부산의 실제 자료를 조회해 후보 공간을 찾고, 상권을 분석하고, 사업 대안·예산·인테리어 가안을 만든 뒤 3D 부산 위에서 공개 투자설명회(IR)를 진행한다. 참여자는 지갑으로 서명해 사업별 금고에 테스트 자금을 예치하고 공동으로 의결한다. 서버가 집행 조건을 확인하며 예치·지출·환급 이체는 Solana에 기록된다.

사업을 발굴하고 기획하는 주체는 AI다. 사람이 사업계획서를 올리는 흐름은 없다.

**대연동 사업을 먼저 보려면** [심사용 ZIP 내려받기](docs/daeyeon-demo.zip?raw=true)를 눌러 압축을 풀고 `index.html`을 여세요. 설치나 로그인 없이 AI의 사업 제안과 손익 가정, 같은 공간의 인테리어 전후 예시, 세 테스트 지갑의 예치·환급을 볼 수 있습니다. 각 거래의 원문은 인터넷에 연결한 뒤 Solana Explorer에서 확인할 수 있습니다.

**앱을 직접 실행하려면** Node 24 이상을 설치하고 인터넷에 연결한 뒤 저장소 폴더에서 아래 명령을 실행하세요. 공공데이터 원본 파일이나 API 키 없이 열립니다.

```bash
npm ci
npm run build
npm run devnet
```

[대연동 사업](http://localhost:8788/?venture=v_66e3ea029a43)을 열면 3D 부산 지도, 주변 점포 분석, AI가 쓴 사업계획과 나레이션이 있는 IR, 인테리어 가안, 사업 금고의 Devnet 예치·환급 기록을 볼 수 있습니다. 지도에는 부산 16개 구·군의 실제 임대 매물과 공실 점포 384곳이 있고, 후보지마다 반경 300m 상권과 업종 적합도를 보여 줍니다. AI가 구·군마다 매물을 골라 기획한 사업 38건 가운데 검증 AI의 반박을 통과한 1건은 투자 모집을 열고, '보완 필요' 판정을 받은 2건은 IR만 공개해 투자 의향을 받습니다(시범 판매로 결제 규모를 확인한 뒤 모집). 나머지는 반박 내용과 함께 ‘검증 보류’로 표시됩니다. 시공 입찰의 ‘예시’ 견적은 AI 가안의 공종별 견적으로 만든 시연용이며 업체 선정·지급 대상이 아닙니다. 저장소에 넣은 공개 자료(`server/examples/public-demo`)를 쓰며, 회원·지갑·거래 기록은 들어 있지 않습니다. 새 사업을 AI로 기획하거나 질문에 AI가 답하게 하려면 `ANTHROPIC_API_KEY`가 필요합니다.

## 실행

```bash
npm install
npm run import:registry      # 부산 상가 자료(공공데이터포털 파일) 적재 — data/raw 에 부산 CSV가 있어야 한다
node scripts/build-districts.mjs
npm run build                # 화면 빌드(web/dist)
npm start                    # http://localhost:8787
```

- Node 24 이상(내장 `node:sqlite` 사용). 자료는 `data/app.db` 에 저장돼 새로고침·서버 재시작 후에도 유지된다.
- AI: `ANTHROPIC_API_KEY` 가 있으면 API, 없으면 이 PC에 로그인된 Claude Code CLI.
- 음성: 키가 없으면 Windows 내장 한국어 음성으로 합성(ffmpeg가 있으면 mp3로 변환).
- Solana: `data/solana/solana-release` 에 Agave v2.2.20 Windows 릴리스를 풀어 두면 서버가 로컬 밸리데이터를 띄운다.
- 외부 서비스는 `.env`에서 설정한다. [환경변수 예시](.env.example)

운영자 승격 코드는 첫 실행 때 `data/keys/admin-code.txt` 에 만들어진다(로그인 후 `POST /api/auth/admin`).

## 해커톤 시연 · Solana Devnet

화면을 빌드한 뒤 `npm run devnet`을 실행하고 사업의 **참여** 탭을 연다. 서버는 `data/app.devnet.db`에 시연용 모집을 연다. 처음 실행할 때 로컬에 공개 사업계획이 있으면 가져오고, 빈 환경에서는 저장소에 넣은 대연동 공개 사업 자료를 쓴다. 이 자료는 `node scripts/export-public-snapshot.mjs`로 다시 만든다. [Devnet 시연 앱](http://localhost:8788)

**로그인 또는 회원 가입 → 지갑으로 로그인**에서 MetaMask, Phantom, Solflare, Backpack, OKX Wallet, Trust Wallet, Bitget Wallet, Coinbase Wallet, Brave Wallet을 선택할 수 있다. 설치하고 사이트 접근을 허용한 Solana 지갑이 먼저 표시된다. 다른 Wallet Standard 지갑도 메시지와 거래 서명을 모두 제공하면 자동으로 나타난다. [지갑 선택 바로 열기](http://localhost:8788/?login=wallet)

처음 쓰는 지갑은 로그인 메시지에 서명한 뒤 별명을 정한다. 이미 별명 계정이 있으면 **이미 가입했어요 · 기존 계정에 연결**을 누른다. 다음에는 같은 지갑으로 서명하면 그 계정의 참여·투표 기록이 열린다. 예치는 금액을 입력한 뒤 별도의 거래 서명을 승인한다. MetaMask로 Devnet 거래를 시연할 때는 PC 확장 프로그램을 사용한다. 지갑이 Solana 메인넷 상태면 서명 전 사전 실행에서 "reverted during simulation"으로 실패하므로, 지갑 설정에서 테스트 네트워크를 켜고 Solana Devnet을 고른 뒤 예치한다. [MetaMask 플랫폼 지원 범위](https://docs.metamask.com/metamask-connect/supported-platforms/)

참여 탭에 표시된 **수수료 지갑**으로 무료 Devnet SOL을 받는다. 테스트 KRWT는 앱의 **테스트 자산 받기**에서 발행한다. 참여자 지갑이 예치에 서명하고 플랫폼이 수수료를 낸다. [Solana 공식 Faucet](https://faucet.solana.com/)

사업의 **참여 → 사업 금고 열기**에서 금고 개설, 테스트 지갑별 예치, 현장 계약 불가 시 미집행 원금 환급을 거래별로 볼 수 있다. 각 단계는 해당 시점의 금고 잔액, 지갑별 금액, 슬롯과 거래 서명을 보여 준다. **예치금 계산**에서는 브라우저에서 금액을 바꿔 참여 비율과 환급액을 계산한다. 모집 현황의 **예비비 옆 물음표**를 누르면 편성 이유와 해당 사업의 산정 금액을 확인할 수 있다. [대연동 사업 금고](http://localhost:8788/?venture=v_66e3ea029a43&tab=invest#escrow)

운영자는 모집을 연 뒤 참여 탭의 **사업 금고 개설**로 KRWT 전용 토큰 계좌를 미리 준비할 수 있다. 참여자가 먼저 예치해도 같은 주소에 계좌가 개설된다. 이미 개설된 금고는 다시 사용한다.

`npm run verify:solana`는 별도 시연 사업에서 세 모의 지갑에 테스트 KRWT를 발행하고, 각 지갑의 서명으로 예치한 뒤 현장 계약 불가 조건에서 전액을 환급한다. 원장 RPC에서 토큰 계좌의 소유자·발행 주소, 거래 서명자, 메모, 입출금 전후의 실제 잔액을 대조하고 원래 지갑의 잔액이 복구된 후 기록을 저장한다. 확인된 Devnet 기록에는 Explorer 링크가 붙는다. `-- --venture=<사업ID>`로 원본 사업을 지정한다. `-- --wait`는 무료 테스트 SOL을 기다린다. 로컬 서버와 밸리데이터에서는 `-- --localnet`으로 실행한다. 같은 사업·계획 버전·가안·목표액의 기록만 참여 탭에 연결한다.

대연동 사업의 검증용 금고에는 세 지갑이 총 89,258,000 테스트 KRWT를 예치했다. 현장 계약이 무산된 사례에서 각 지갑으로 전액이 반환되어 금고 잔액이 0이 됐다. 참여 탭에서 여섯 건의 잔액 변화를 재생하거나, 로그인 없이 공개 원장을 열 수 있다. [첫 예치 영수증](https://explorer.solana.com/tx/2aGBYwbeGZR94PyidFudkbL1V3JAFEp88vZ2fobpNQ718GVv1bF3Buh8cEELWoqfLnyGc3WUU7YNMaAn7QTuPVBh?cluster=devnet) · [마지막 환급 영수증](https://explorer.solana.com/tx/3XymQw1qiW8aNYRbJJ6WUJML9xDuXK4HjQXEXmQqaZxCdUXKxnpdcQSGUakLvs71vzyHRRDXQuoM8dqrnFw5kvbg?cluster=devnet)

참여 탭의 투자 의향은 현재 사업안을 본 회원의 자발적 응답이다. 지갑 연결 전에도 응답·수정·철회할 수 있다. 모집액과 의결권은 확인된 예치를 기준으로 계산한다.

예치·환급·집행은 SPL Token 거래다. 부지 확정 투표와 지출 승인 조건은 서버에 기록하며 사업 금고의 출금 키도 서버가 보관한다.

## 구조

```
server/
  index.js            Express 서버, SSE, 정적 파일
  db.js               SQLite 스키마
  data/osm.js         OpenStreetMap(Overpass) 조회와 영업시간 해석
  lib/                매물 · 상권 · 사업 탐색/예산/인테리어 · IR · 나레이션 · 렌더 · PPT · 공간(도면·사진→3D)
                      자금(funding) · 의결(gov) · 현장/공사/채용/광고(work) · 운영/정산/종료(operate)
  mcp/                MCP 서버 12개(registry, planning-servers, review-server, ir-servers, stdio)
  ai/                 provider(Claude API·CLI) · agent(MCP 도구 실행) · planner · irwriter · qa
  chain/solana.js     사업별 에스크로(SPL Token), 예치·집행·환급·분배, 로컬 밸리데이터 관리
  routes/             api · ir · ops · tiles
shared/               화면과 서버가 함께 쓰는 계산·규칙(model, catalog, twin, policy)
web/src/
  map/                MapLibre 3D 트윈(style, director: 강조·기둥·경쟁점·영업시간 장면)
  ir/                 IR 재생 엔진(player), 자막·제어(PlayerBar), 무대(Stage), 슬라이드
  space/              매장 3D 트윈(도면 → 벽 세우기, 가안별 집기 배치)
  panels/             지역·레이어, 계정(오른쪽 위 로그인·내 페이지), 사업 패널(개요·분석·공간·IR·질문·참여·커뮤니티·진행·운영)
scripts/              자료 적재, 검증(verify-flow), 화면 캡처(shot)
```

## AI 파이프라인

```
MCP1 매물 → MCP2 상권 → MCP3 사업 탐색 → MCP4 예산(+30%) → MCP5 인테리어 가안
        → MCP12 사업 논리 검증(반박 → 기획 AI 수정 → 재검증, 통과 못 하면 보류)
        → MCP6 IR 대본 → 대본 검증 AI → MCP7 나레이션 → MCP10 PPT · MCP8 영상 · MCP9 트윈 장면
        → MCP11 질의응답
```

Claude가 각 MCP 서버의 도구를 직접 호출한다. 진행 중인 작업은 화면 위쪽에 표시되고, 기록은 `node scripts/tasks.mjs` 로 본다.

사업 논리 검증(MCP12)은 기획 AI와 다른 역할의 AI가 "근처에 시설이 있다"를 "그 사람들이 고객이다"로 바꿔 쓰지 않았는지 고객 입장에서 반박한다. 통과한 계획만 IR로 넘어가고, 반박 내용은 사업 패널의 분석 탭과 IR에 그대로 나온다.
같은 숫자를 쓰도록, 금액은 `shared/model.js` 한 곳에서만 계산하고 점포 선택 규칙은 `shared/twin.js` 한 곳에서만 정한다. IR 대본은 브리프에 없는 숫자를 쓰면 저장되지 않는다.

### 현장 사진과 3D 가안의 전후 비교

사업의 **공간 → 인테리어 전후 비교 → 3D 배치 보기**에서 적용 전과 후를 같은 카메라로 돌려 본다. **나란히**는 두 모형을 같은 크기로 보여 준다. **겹쳐 보기**에서는 경계를 밀거나 방향키로 움직이고, **전**과 **후**는 한쪽을 화면 가득 보여 준다. **집기 가까이**를 누르면 진열대 등 주요 집기를 자세히 볼 수 있다. 사진이 있는 가안에서는 **사진**을 눌러 같은 창에서 비교한다. 대연동 반찬가게의 세 가안은 현장 사진과 실측 도면을 확보하기 전의 예시다. [대연동 3D 전후 비교](http://localhost:8788/?venture=v_66e3ea029a43&tab=space#compare-3d) · [사진 크게 보기](http://localhost:8788/?venture=v_66e3ea029a43&tab=space#compare)

MCP 도구 `digital-twin.compare_listing_photo`는 사업·가안·사진을 받아 `before_url`, `after_url`, `example`, `available`, `comparison_key`를 돌려준다. 공개된 가안 이미지는 원본 사진과 같은 구도이며, 도면·집기·마감이 바뀌면 새 배치에 맞는 이미지를 등록한다.

현장 담당자와 운영자는 공간 탭에서 원본을 올린 뒤 제작한 이미지를 등록하거나 `IMAGE_PROVIDER=openai`와 `OPENAI_API_KEY`를 설정해 새 이미지를 생성할 수 있다. `digital-twin.prepare_listing_photo`는 담당자의 인증으로 원본과 선택한 3D 렌더를 함께 편집기에 보낸다. 실내는 집기 배치, 외관은 정면도를 참조한다. 담당자가 원본·가안·3D를 비교하고 **확인한 이미지 공개**를 누르면 관람자에게도 보인다.

## 인테리어 시공 입찰

사업의 **공간 → 이 가안에 입찰하기** 또는 **시공 입찰** 탭을 엽니다. 일반 회원은 AI 가안의 3D와 기획 견적을 본 뒤 같은 가안의 시공 가격·기간·범위를 제시하거나, 자체 설계명과 변경 내용을 제출할 수 있습니다. 사업자는 자기 IR 덱(PDF·PPTX), 시공 포트폴리오 최대 4개(PDF·PPTX·JPG·PNG·WebP), 이번 입찰의 설계 이미지와 포트폴리오 사이트를 제출할 수 있습니다. 첨부당 최대 12MB이며, 제출 자료에는 업체명이 표시됩니다. [대연동 시공 입찰](http://localhost:8788/?venture=v_66e3ea029a43&tab=bids)

예치 참여자는 확정 가안과 검수 일정이 준비되면 견적과 IR을 열어 보고 업체를 선정하거나 재입찰을 선택합니다. 선정 대상 업체는 본인 수취 지갑을 연결해야 합니다. 인테리어 예산을 넘는 낙찰안은 가용 예비비 사용을 따로 의결합니다. 계약액은 공정별로 배분하며 현장 검수를 거쳐 업체 지갑에 지급합니다.

선정된 업체의 견적·가안·수취 지갑·공정별 지급액·첨부 파일 해시를 계약 원문으로 보관합니다. 업체가 외부 포트폴리오를 연결한 경우에는 제출 당시의 URL을 기록합니다. 사업 금고의 권한 지갑이 Solana Memo로 원문의 SHA-256에 서명합니다. 공정 검수 뒤에는 계약과 검수 근거의 해시를 실제 KRWT 이체와 같은 거래에 기록합니다. **참여 → Solana 원장 대조**는 RPC에서 거래 원문을 읽어 서명자, 금고, 수취 계정, 금액과 잔액 변동을 확인합니다. 투표 집계와 현장 검수 승인은 앱에서 처리합니다. Agave 실행 파일이 설치된 환경에서는 `npm run verify:contract`로 임시 원장과 메모리 DB에서 이 과정을 검증할 수 있습니다.

심사용 열람본은 `npm run demo:export -- <사업 id>`로 생성합니다. 출력한 ZIP의 파일을 같은 경로에 풀면 외부 서버 없이 읽을 수 있습니다. 웹에서 AI 기획·IR·미디어 생성을 시작할 때는 운영자 계정을 사용합니다.

## 검증

```bash
node scripts/verify-flow.mjs <사업 id> halt   # 모집 → 현장 전제 실패 → 전액 환급
node scripts/verify-flow.mjs <사업 id> full   # 모집 → 재동의 → 의결 → 공사 → 채용 → 광고 → 개업 정산 → 운영 → 분배 → 추가 모집 → 종료
node scripts/verify-ui.mjs <사업 id>          # 브라우저에서 가입 → 지갑 → 예치 → 투표를 버튼으로
```

실제 서버 API, 실제 로컬 체인, 실제 AI 호출로 돌린다. 공개 사업을 건드리지 않도록 사업계획을 복제한 검증용 사업(공개 목록에 나오지 않음)과 검증용 회원을 쓴다. 결과는 `data/verify-flow-result.json`.

지갑 인증과 계정 연결은 빌드 후 `node --test scripts/verify-wallets.mjs scripts/verify-wallet-ui.mjs`로 검증한다. 브라우저 검사는 메모리 회원 장부와 테스트 서명자를 사용한다. 로컬 Solana 원장에 예치하고 투표하는 과정은 `node scripts/verify-ui.mjs <사업 id> --phantom-adapter`로 확인한다.

시범 판매의 접근 권한, 미입력과 결제 0건의 구분, 수정 충돌, 이전 계획 기록 보존은 `node --test scripts/verify-ir-evidence.mjs`로 확인한다. 이 검사는 메모리 데이터베이스에서 실행된다.

## 자료 표기 원칙

- 공실 여부, 임대 가능 여부, 임대 조건, 현장 상태는 따로 기록한다. 확인하지 못한 항목은 `현장 확인 필요`.
- 확인한 사실과 AI의 가설을 나눠 보여준다. 수익은 가정과 계산식을 함께 보여주고 화면에서 가정을 바꿔 볼 수 있다.
- 영업시간이 기록된 점포 수와 유동인구는 다른 정보다. 유동인구·매출 자료는 확보하지 못했다고 표시한다.
- 수행하지 않은 작업을 완료로 표시하지 않는다. 연결이 없는 외부 기능은 원인과 필요한 설정을 보여준다.
