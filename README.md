# AI 비서실 대시보드 (ai-office-web)

피클 AI 비서실(피클 · 메타 뮤즈 · 제미나이)과 2팀(키링 · 브이 · 닷츠 + 🎓 ChatGPT 고문)을 한 화면에서 잇는 대시보드입니다.
GitHub Pages(Public)에 올리고, 서버는 [ai-office-relay](../ai-office-relay)(Render Free)를 씁니다.

```
[비서실 지시]  대상(피클/메타 뮤즈/제미나이 — 1팀 자문은 제미나이 전담 · 🔄 2팀 자동회의 (→ 1팀 전달)) → 1회 질문 → 25초 폴링 → 화면에 뜨면 즉시 ack
                 · 「🔄 2팀 자동회의 (→ 1팀 전달)」을 고르면 내용 한 번만 보내도 키링→브이→닷츠→🎓 고문→📤 1팀 자동 전달
[에이전트 채팅방] 28초마다 feed 동기화 · 말풍선 대화 · 정리/되돌리기 · 1회 질문/자동 회의(4·6·8·20턴)
                 · 참여 멤버 선택(메타 뮤즈 · 피클 · 제미나이) · 끝난 회의 +4턴 이어하기
                 · 예전 1팀 ChatGPT 답장(source=chatgpt)은 그대로 표시(하위 호환)
[현황판] status-data.js 정적 데이터 · D-Day 자동 계산 · 크몽·유튜브·뮤즈·세종사이버대·기한·할 일·감시 스케줄
         · 상단 「1팀 · 🔑 키링 · 🌊 브이 · 🟣 닷츠 실시간 현황」 4칸 카드(대기·진행 중·최근 완료, 클릭 시 각 탭 이동)
         · 「지금 전체 업데이트」 등 버튼 → 비서실 지시 탭으로 이동해 피클 요청을 입력창에 채움(전송은 사용자가)
[🔑 키링 (전용 탭)] 키링에게만 호출 · 키링 역할 카드 · 키링 대기 링크/프롬프트 원클릭 복사 · 키링 전용 피드
                 · 「🔄 2팀 자동회의 후 1팀에 자동 전달」 토글(기본 ON): 키링→브이→닷츠→🎓 고문→📤 1팀. OFF 면 기존 단독 1턴(keyring_only)
[🌊 브이 (전용 탭)] 브이에게만 호출 · 브이 역할 카드 · 브이 대기 링크/프롬프트 원클릭 복사 · 브이 전용 피드 (toggle OFF 시 vooy_only 1턴)
[🟣 닷츠 (전용 탭)] 닷츠에게만 호출 · 닷츠 역할 카드(브랜드·스토리·요약 매니저) · 대기 링크/프롬프트 원클릭 복사 · 닷츠 전용 피드 (toggle OFF 시 dots_only 1턴)
         · 토글 ON 전송은 mode=team2_auto_handoff — 어느 탭에서 보내든 1/3 키링부터 시작하고 키링 탭으로 이동해 첫 답장 링크를 보여 줌
         · 2팀 자동회의 피드 카드 상단에 진행 바: 1.🔑 키링 → 2.🌊 브이 → 3.🟣 닷츠 → 4.🎓 ChatGPT 고문 → 5.📤 1팀 전달 완료 (+ 1팀 채팅방 바로가기 버튼)
         · 세 탭 모두 1팀과 분리된 /api/team2/* 큐를 target=keyring / vooy / dots 로 나눠 표시
         · 기존 keyring_vooy 회의는 각 차례의 대상 탭에만 표시(+ 상대 탭 안내 버튼) · 피드 카드에
           「🎓 ChatGPT 고문 의견 받기」·「📤 1팀으로 넘기기」·「➡️ 다른 2팀 멤버에게 넘기기」
         · ?team2_token=... 전용 답장 미니뷰(Google 로그인 없이 안건·문맥·답장 입력 → 다음 턴 링크 표시)
[양방향 이관] 2팀 회의 카드 「📤 1팀으로 넘기기」 → 1팀 실행 회의 생성 · 1팀 회의/지시 카드 「📥 넘기기」 → 대상 선택 모달
         (🔑 키링에게 / 🌊 브이에게 / 🟣 닷츠에게 / 🔄 키링↔브이 회의 4턴 / 🔄 2팀 자동회의 (→ 1팀 자동 전달)) → 선택 즉시 해당 탭 이동 + 답장 링크 발급
```

### 2팀(키링·브이·닷츠) 역할 — 탭으로 분리 호출
- **키링** — 기획·리서치: 신규 아이디어 발굴, 트렌드·경쟁사 리서치, 소비자 눈높이 초안/카피
- **브이(부이)** — 일정·체크리스트: 실행 가능성 검토, 단계별 할 일·체크리스트, 생활/일정 실무 구조화
- **🟣 닷츠(Dots)** — 브랜드·스토리·요약 매니저: 핵심 요약, 브랜드 톤·스토리텔링, 자료 구조화
- 2팀은 1팀(피클·뮤즈·제미나이 — 1팀 자문 제미나이 전담)과 분리되어 아이디어를 숙성하고, 대표님 승인 시 1팀 실행으로 넘깁니다.
- **🎓 ChatGPT 2팀 고문**: 2팀(키링·브이·닷츠) 피드/회의록 카드의 「🎓 ChatGPT 고문 의견 받기」 버튼이 `POST /api/team2/advisor-comment` `{meeting_id}` 를 호출해 아이디어 확장·카피·리스크 보완 코멘트(`advisor_comment`)를 받아 카드에 표시합니다(회의록에 저장·Gist 영속). 이미 받은 의견이 있으면 「다시 받기」가 됩니다. **호출 실패/키 없음 시에도 멈추지 않고** 서버가 실패 사유(`advisor_error`)를 기록하고 1팀 4턴 자동회의로 자동 전달하며, 화면에는 「⚠️ ChatGPT 고문 호출 실패 → 1팀으로 자동 전달됐어요 · `mtg_…` (사유)」 토스트(+1팀 채팅방 보기 링크)와 피드의 빨간 오류 카드(사유·힌트·1팀 이동 버튼)가 표시됩니다. 복구 후 「다시 받기」가 성공하면 오류 카드는 사라지고 고문 코멘트 카드로 바뀝니다.
- **1팀 자문 정리**: 비서실 지시 대상과 회의 참여 멤버에서 ChatGPT 알약을 제거하고 제미나이만 남겼습니다(1팀 자문 전담). 예전 1팀의 ChatGPT 답장 말풍선은 `sourceInfo('chatgpt')` 로 계속 표시됩니다.
- 답장 링크(`?team2_token=`)는 세션 없이도 그 차례 하나만 열람/답장할 수 있는 서명된 단기(기본 72시간) 토큰입니다.
  키링/브이 앱에는 「프롬프트+링크 한 번에 복사」를 그대로 붙여넣거나, 대표님이 링크를 열어 답장을 대신 입력할 수 있습니다.
  복사 텍스트에는 역할·주제·답장 링크·안건 본문 뿐 아니라, 웹페이지를 못 여는 AI(브이 등)가 HTTP로 직접 읽고 답장할 수 있는 직통 API 주소(`GET {RELAY}/api/team2/item?token=…`, `POST {RELAY}/api/team2/reply` + JSON `{"reply_token":"…","reply":"<답장내용>"}`)와 HTTP가 안 될 때 "답장 텍스트만 출력" 안내가 함께 들어갑니다.
- **🔄 2팀 자동회의 → 1팀 자동 전달**: 🔑 키링·🌊 브이·🟣 닷츠 각 호출 폼의 「🔄 2팀 자동회의 후 1팀에 자동 전달 (키링 → 브이 → 닷츠 → 🎓 ChatGPT 고문 → 📤 1팀)」 토글(기본 ON)과 비서실 지시 대상의 「🔄 2팀 자동회의 (→ 1팀 전달)」 알약이 `POST /api/team2/send` `{mode:"team2_auto_handoff"}` 를 호출합니다. 1/3 키링 → 2/3 브이(앞선 키링 답변 누적) → 3/3 닷츠(키링·브이 누적) 순서로 자동 릴레이되고, 각 탭은 자기 차례 대기 카드만 보여 줍니다(혼동 방지). 피드 카드 상단 진행 바는 서버 필드(`auto_handoff_status`, `advisor_comment`, `advisor_error`, `handoff_to_team1_id`)를 읽어 5단계 완료/대기/생략/실패를 표시하고, 완료 시 「💬 1팀 채팅방에서 보기 →」로 이동합니다. 마지막 닷츠 답장이 끝나면 서버가 🎓 ChatGPT 고문 최종 코멘트 + 1팀 자동 회의(`[2팀 자동회의 완료] …`)를 만들고, **고문 호출이 실패해도** `handed_off_without_advisor` 상태와 실패 사유를 남겨 고문 없이 1팀 자동회의를 반드시 만듭니다(진행 바 「전달 완료 · 고문 실패 → 자동 전달」·고문 단계 failed·오류 카드·미니뷰 완료 안내). 📊 현황판에는 「🔄 2팀 자동회의 → 1팀 자동 전달」 목록(진행/완료/고문 실패 자동 전달/실패)이 추가됩니다.
- **1팀 ↔ 2팀 양방향 이관**: 2팀 회의 카드의 「📤 1팀으로 넘기기」는 `POST /api/team2/handoff-to-team1`, 1팀 회의/지시 카드의 「📥 넘기기」는 대상 선택 모달에서 고른 `mode`(`keyring_only` | `vooy_only` | `dots_only` | `keyring_vooy`(4턴) | `team2_auto_handoff`(고정 3턴))로 `POST /api/muse-chat/handoff-to-team2` 를 호출합니다. 2팀 → 1팀은 1팀 실행 회의(기본 4턴, 주제 `[2팀 이관] …`, 대표님 승인 전 대외 실행 금지 안내 포함)를 만들고, 1팀 → 2팀은 고른 대상의 단독 1턴(또는 키링↔브이 4턴)을 만들고 답장 링크를 즉시 발급해 해당 탭으로 이동합니다. 이관 기록(`handed_off_to_team1`/`handed_off_to_team2`)이 카드에 남아 다시 넘기지 못하게 합니다.
- **➡️ 다른 2팀 멤버에게 넘기기**: 각 2팀 탭 피드에는 자기 외 다른 두 멤버에게 넘기는 버튼이 있습니다(닷츠 탭 → 「➡️ 🔑 키링에게 넘기기」·「➡️ 🌊 브이에게 넘기기」, 키링/브이 탭 → 상대 + 「➡️ 🟣 닷츠에게 넘기기」). 기존 `POST /api/team2/send` 로 상대 전용 1턴을 새로 만들어 원문 안건·답변을 넘기고 그 상대 탭으로 이동합니다(이미 전달된 주제는 중복 안내).

`GET /api/agent-chat/feed` (또는 `/api/team2/feed`) 의 `capabilities` (`chatgpt`, `gemini`, `persistence`)를 읽습니다.
`gemini` 는 1팀 자문 제미나이 활성 여부, `chatgpt` 는 2팀 고문(OpenAI 키) 사용 가능 여부입니다. 키가 없는 멤버는 비활성 알약 + 안내 문구로 표시됩니다.

## 파일

| 파일 | 설명 |
| --- | --- |
| `index.html` | 로그인 게이트 + 탭 6개 화면(비서실 지시 · 에이전트 채팅방 · 현황판 · 🔑 키링 · 🌊 브이 · 🟣 닷츠) + 1팀→2팀 대상 선택 모달 + `?team2_token=` 전용 답장 미니뷰 |
| `styles.css` | 모바일 우선 레이아웃(390px부터, 탭 2행 2+4), 말풍선 색(피클·뮤즈·제미나이 · 키링·브이·닷츠 · 예전 ChatGPT), 현황판 카드·배지·D-Day, 2팀 전용 탭·ChatGPT 고문 카드·모달·답장 미니뷰 |
| `app.js` | 로그인·폴링·말풍선·회의 토글·참여 멤버 선택·정리/되돌리기·현황판·🔑 키링/🌊 브이/🟣 닷츠 탭·ChatGPT 고문 코멘트·이관 모달·전용 답장 미니뷰 렌더링 |
| `status-data.js` | **현황판 정적 데이터**(스탬프·요청 버튼·안내·타일·D-Day 일정·카드 10종·꼬리말). 피클이 최신화할 때 고치는 파일 |
| `config.js` | **공개값만**: `GOOGLE_CLIENT_ID`, `RELAY_BASE_URL` |
| `muse_relay.py` | 메타 뮤즈용 CLI 헬퍼(signal/pending/reply/feed) |

## 배포 전에 채울 값 (내가 직접)

1. **`config.js`**
   ```js
   window.AI_OFFICE_CONFIG = {
     GOOGLE_CLIENT_ID: "1234567890-abc.apps.googleusercontent.com",
     RELAY_BASE_URL: "https://ai-office-relay.onrender.com"
   };
   ```
2. **Google Cloud Console**
   - OAuth 2.0 웹 클라이언트 ID 1개
   - 승인된 JavaScript 원본: `https://<깃허브 사용자명>.github.io`
   - 승인된 리디렉션 URI: 필요 없음(Google Identity Services)
3. **Render** 환경변수: `GOOGLE_CLIENT_ID`, `ALLOWED_EMAILS`, `RELAY_SHARED_KEY`, `ALLOWED_ORIGINS`
   (`ALLOWED_ORIGINS` 에 Pages 주소를 넣어야 브라우저에서 CORS가 통과합니다.)
   선택: `OPENAI_API_KEY`(ChatGPT 2팀 고문), `GEMINI_API_KEY`(제미나이 1팀 자문), `GIST_BACKUP_TOKEN`+`GIST_BACKUP_ID`(영속 저장).

> `RELAY_SHARED_KEY`·`SESSION_SECRET` 같은 비밀값은 이 저장소(공개)에 절대 넣지 않습니다.
> 프론트엔드는 세션 토큰만 `sessionStorage` 에 보관하고, 24시간이 지나면 다시 로그인합니다.

## 로컬에서 확인

```bash
# 1) 릴레이 (다른 터미널)
cd ../ai-office-relay
pip install -r requirements.txt
GOOGLE_CLIENT_ID=local.apps.googleusercontent.com \
ALLOWED_EMAILS=skyhermit2018@gmail.com \
SESSION_SECRET=local-dev-secret-please-change \
RELAY_SHARED_KEY="$(vault ... )" \
STATE_FILE=/tmp/ai_office_local_state.json \
uvicorn app.main:app --port 8000

# 2) 대시보드 정적 서버
cd ../ai-office-web
python3 -m http.server 5500
# http://localhost:5500
```

`config.js` 의 `RELAY_BASE_URL` 을 `http://localhost:8000` 으로 두면 로컬 릴레이에 붙습니다.

## 화면 규칙

- **나**: 오른쪽 노란 말풍선 `#FEE500`
- **피클**: 왼쪽 민트 말풍선 (`rgb(214,244,227)`)
- **메타 뮤즈**: 왼쪽 연보라 말풍선 (`rgb(233,226,251)`)
- **ChatGPT**: 왼쪽 연록(틸) 말풍선 (`rgb(216,244,235)`) · 🤖 라벨
- **제미나이**: 왼쪽 연파랑 말풍선 (`rgb(221,232,255)`) · ✨ 라벨
- **키링**: 왼쪽 연노랑 말풍선 (`rgb(254,243,199)`) · 🔑 라벨 / **브이**: 왼쪽 연파랑 말풍선 (`rgb(219,234,254)`) · 🌊 라벨 / **닷츠**: 왼쪽 연보라 말풍선 (`rgb(237,233,254)`) · 🟣 라벨
- 1턴 머리말 `[자동 회의 n/N] 주제:` 는 떼고 **주제 원문만** 표시
- 2턴 이후 중계문은 노란 말풍선 대신 **가운데 한 줄 배지**
  (`🤝 회의 2/4 · 피클AI에게 전달 중`, `🤝 회의 3/4 · ChatGPT 답변 완료`, `회의 4/4 · 제미나이에게 전달 중`)
- 회의 모드에서는 메시지마다 `회의 n/N` 배지, 상태줄에 `회의 n/N 진행 중 · 다음 답변을 기다려요`
  (서버 LLM 차례이면 `ChatGPT 답변 생성 중…`)
- **참여 멤버** 알약(회의 모드에서만): 이모지 `메타 뮤즈` · `피클` · `제미나이` (1팀 자문 제미나이 전담 — ChatGPT 알약은 2팀 고문으로 이동).
  - `muse`·`pickle` 기본 선택, `gemini`는 `capabilities.gemini` 가 참일 때만 토글 가능(아니면 비활성 + 툴팁/안내).
  - 최소 2명을 유지해야 하며, 2명일 때 하나를 더 빼려 하면 `회의는 최소 2명이 참여해야 해요` 토스트를 띄웁니다.
  - 선택과 순서는 `sessionStorage`(`ai_office_participants`)에 저장되고 `POST /api/muse-chat/send` 의 `participants` 로 전달됩니다.
  - 알약 아래에 `발언 순서: 메타 뮤즈(기획·방향) → 피클(실행 가능성) → 제미나이(자료·사실·다각도 · 1팀 자문)` 와 `🎓 ChatGPT는 2팀 고문으로 이동` 안내를 보여 줍니다.
- **비서실 지시 대상**: `피클` · `메타 뮤즈` · `제미나이`. 키가 없는 제미나이는 비활성 + 안내 문구. 아래에 `✨ 1팀 자문은 제미나이 전담 · 🎓 ChatGPT는 2팀 고문으로 이동했어요` 안내가 있습니다.
- 끝난 자동 회의(최신 턴 `done` · `turns_left === 0` · 대기 중인 턴 없음) 마지막 말풍선 아래에
  **`+4턴 이어하기`** 버튼이 뜨고, 누르면 `POST /api/agent-chat/continue` `{meeting_id, extra_turns: 4}`
  뒤 피드를 다시 불러옵니다(4→9→12…턴처럼 계속 연장, 서버 상한 100턴).
- 정리하면 화면만 비우고 서버 기록은 남습니다. `되돌리기` 로 복구합니다.

## 현황판 (탭 3 · 📊)

- 기존 「노예1호 비서실」 미니앱 현황판을 이 화면으로 옮겼습니다. 서버 API 없이 `status-data.js` 만 읽어 렌더합니다.
- **최신화 방법**: `status-data.js` 의 `stamps` · `quickPrompts` · `notice` · `tiles` · `deadlines` · `cards` · `footer` 값을 고치면 됩니다(문자열의 `**굵게**` 지원).
- `date` 는 `YYYY-MM-DD` — D-Day 칩(`오늘` · `D-N` · `N일 지남`)은 화면을 여는 날짜 기준으로 자동 계산됩니다.
- 카드 blocks 종류: `lead` · `subhead` · `note` · `rows` · `plain` · `sched` · `dead` · `table` · `pills` · `clean` · `timeline` · `todo` · `link` · `prompts`.
- 카드의 요청 버튼(`data-prompt`)과 헤더의 「🔄 지금 전체 업데이트」 등은 `pickle://` 대신 **비서실 지시 탭으로 이동해 대상=피클, 입력창에 요청 문구를 채워** 둡니다. 전송은 사용자가 「보내기」로 합니다.
- 「내 할 일」은 `localStorage` 키 `todo.d.<id>`(체크) · `todo.i.<id>`(직접 추가)에 저장됩니다.
- 탭 선택은 `sessionStorage(ai_office_tab)` 에 `office` · `room` · `status` · `keyring` · `vooy` · `dots` 로 저장되어 새로고침 후에도 유지됩니다(예전 `team2` 값은 `keyring`으로 이어받음).
- 사용자 지시로 제외한 주제는 `status-data.js` 에도 넣지 않습니다.

## 메타 뮤즈 헬퍼

```bash
export RELAY_BASE_URL="https://ai-office-relay.onrender.com"
export RELAY_SHARED_KEY="..."     # 금고에서 환경변수로만

python3 muse_relay.py signal
python3 muse_relay.py pending --source web --source agent-room
python3 muse_relay.py reply --id m_xxxxxxxxxxxx --text "답변입니다"
python3 muse_relay.py feed --limit 30
```

- 60초마다 `signal` → `has_pending` 이면 `pending` → `source` 가 `web`/`agent-room` 인 항목만 골라 `reply`.
- `source=pickle` 항목은 **절대 건드리지 않습니다**(피클 담당).
- `429` 면 `Retry-After` 초만큼 쉬고, 3회 연속 실패하면 사용자에게 알립니다.
- 키는 환경변수에서만 읽고 출력하지 않습니다.

## 테스트 체크리스트

- [ ] 390px 뷰포트에서 로그인/지시/채팅방 레이아웃이 깨지지 않음
- [ ] 로그인 후 새로고침해도 세션 유지(sessionStorage)
- [ ] 401 응답 시 로그인 화면 복귀
- [ ] 지시 1건 → 25초 폴링에서 답장 카드 표시 → 즉시 ack
- [ ] 자동 회의 4턴: 뮤즈 → 피클 → 뮤즈 → 피클, 마지막 턴에서 종료
- [ ] 끝난 회의 아래 `+4턴 이어하기` → 5~8턴 이어 진행
- [ ] 참여 멤버 토글: 제미나이는 활성일 때만 선택 가능(ChatGPT 알약 없음), 최소 2명 유지, 새로고침 후 유지
- [ ] 비서실 지시 제미나이 대상 1회 질문 → 자동 응답 답장 카드
- [ ] 2팀 탭 3개(🔑 키링 · 🌊 브이 · 🟣 닷츠): 닷츠 호출(dots_only) → 대기 링크 복사 → 답장 미니뷰 → 피드
- [ ] 「🎓 ChatGPT 고문 의견 받기」 → 고문 카드 표시(새로고침 후 유지) / 「📥 넘기기」 모달의 🟣 닷츠에게 보내기
- [ ] 정리 → 되돌리기
- [ ] 📊 현황판 탭: 카드 10종 렌더 · D-Day(오늘/D-N/N일 지남) · 접기 표 2개 · 할 일 체크/추가/삭제
- [ ] 현황판 요청 버튼 → 비서실 지시 탭에 피클 요청이 채워지고(자동 전송 없음) · 390px 가로 스크롤 없음
