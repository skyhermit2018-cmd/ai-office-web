# AI 비서실 대시보드 (ai-office-web)

피클 AI 비서실 · 메타 뮤즈 · 피클 · ChatGPT · 제미나이를 한 화면에서 잇는 대시보드입니다.
GitHub Pages(Public)에 올리고, 서버는 [ai-office-relay](../ai-office-relay)(Render Free)를 씁니다.

```
[비서실 지시]  대상(피클/메타 뮤즈/ChatGPT/제미나이) → 1회 질문 → 25초 폴링 → 화면에 뜨면 즉시 ack
[에이전트 채팅방] 28초마다 feed 동기화 · 말풍선 대화 · 정리/되돌리기 · 1회 질문/자동 회의(4·6·8·20턴)
                 · 참여 멤버 선택(메타 뮤즈 · 피클 · ChatGPT · 제미나이) · 끝난 회의 +4턴 이어하기
```

`GET /api/agent-chat/feed` 의 `capabilities` (`chatgpt`, `gemini`, `persistence`)를 읽어
ChatGPT·제미나이 활성 여부를 정합니다. 키가 없는 멤버는 비활성 알약 + 안내 문구로 표시됩니다.

## 파일

| 파일 | 설명 |
| --- | --- |
| `index.html` | 로그인 게이트 + 탭 2개 화면 |
| `styles.css` | 모바일 우선 레이아웃(390px부터), 말풍선 4색(피클·뮤즈·ChatGPT·제미나이) |
| `app.js` | 로그인·폴링·말풍선·회의 토글·참여 멤버 선택·정리/되돌리기 |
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
   선택: `OPENAI_API_KEY`(ChatGPT), `GEMINI_API_KEY`(제미나이), `GIST_BACKUP_TOKEN`+`GIST_BACKUP_ID`(영속 저장).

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
- 1턴 머리말 `[자동 회의 n/N] 주제:` 는 떼고 **주제 원문만** 표시
- 2턴 이후 중계문은 노란 말풍선 대신 **가운데 한 줄 배지**
  (`🤝 회의 2/4 · 피클AI에게 전달 중`, `🤝 회의 3/4 · ChatGPT 답변 완료`, `회의 4/4 · 제미나이에게 전달 중`)
- 회의 모드에서는 메시지마다 `회의 n/N` 배지, 상태줄에 `회의 n/N 진행 중 · 다음 답변을 기다려요`
  (서버 LLM 차례이면 `ChatGPT 답변 생성 중…`)
- **참여 멤버** 알약(회의 모드에서만): 이모지 `메타 뮤즈` · `피클` · `ChatGPT` · `제미나이`.
  - `muse`·`pickle` 기본 선택, `chatgpt`·`gemini`는 `capabilities` 가 참일 때만 토글 가능(아니면 비활성 + 툴팁/안내).
  - 최소 2명을 유지해야 하며, 2명일 때 하나를 더 빼려 하면 `회의는 최소 2명이 참여해야 해요` 토스트를 띄웁니다.
  - 선택과 순서는 `sessionStorage`(`ai_office_participants`)에 저장되고 `POST /api/muse-chat/send` 의 `participants` 로 전달됩니다.
  - 알약 아래에 `발언 순서: 메타 뮤즈(기획·방향) → 피클(실행 가능성) → ChatGPT(논리·구조·대안) → 제미나이(자료·사실·다각도)` 를 보여 줍니다.
- **비서실 지시 대상**: `피클` · `메타 뮤즈` · `ChatGPT` · `제미나이`. 키가 없는 ChatGPT·제미나이는 비활성 + 안내 문구.
- 끝난 자동 회의(최신 턴 `done` · `turns_left === 0` · 대기 중인 턴 없음) 마지막 말풍선 아래에
  **`+4턴 이어하기`** 버튼이 뜨고, 누르면 `POST /api/agent-chat/continue` `{meeting_id, extra_turns: 4}`
  뒤 피드를 다시 불러옵니다(4→9→12…턴처럼 계속 연장, 서버 상한 100턴).
- 정리하면 화면만 비우고 서버 기록은 남습니다. `되돌리기` 로 복구합니다.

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
- [ ] 참여 멤버 토글: ChatGPT·제미나이는 활성일 때만 선택 가능, 최소 2명 유지, 새로고침 후 유지
- [ ] 비서실 지시 ChatGPT·제미나이 대상 1회 질문 → 자동 응답 답장 카드
- [ ] 정리 → 되돌리기
