# Proofline으로 Rattle과 AnTT 읽기

Proofline에서 가장 유용한 출발점은 코드 한 줄이다. 예를 들어 루프 안의 덧셈 한 줄에서 시작해 그 연산이 안전한 이유를 찾고, 관련 명세를 바꾸면 어떤 증명을 다시 읽어야 하는지 확인할 수 있다.

## 구조

```mermaid
flowchart TD
  editor["Neovim · .rt와 .antt"] --> ui["Lua · 명령, Infoview, 팝업"]
  ui --> host["TypeScript LSP · 열린 버퍼, 위치 변환, 소스 인덱스"]
  host --> wasm["Rattle → Wasm · 이름 연결, 의존성 탐색, 증명 안내"]
  wasm --> links["소스에서 추정한 계약과 증명 위치"]
  host -->|명시적 검사| driver["Rattle · Linux 증분 컴파일러 세션"]
  driver --> facts["타입 오류, 호출 대상, 매크로 확장"]
  editor -->|독립 antt-project.json| checker["upstream antt lsp"]
  checker --> goals["현재 줄의 목표와 진단"]
  links --> view["Infoview와 정의 이동"]
  facts --> view
  goals --> view
```

| 알고 싶은 것 | 먼저 실행할 명령 | 결과를 읽는 법 |
| --- | --- | --- |
| 이 함수는 무엇을 요구하고 보장하나 | `:RattleInfo` | CONTRACT 아래의 실제 사전·사후조건을 읽는다. |
| 이 줄의 증명 후보는 무엇인가 | `:RattlePeek` | 한 번만 팝업으로 본다. ▶는 해당 연산과 이름이 유일하게 연결된 후보다. |
| 증명이나 루프 조건으로 갈 수 있나 | `:RattleProof`, `:RattleInvariant` | 한 곳이면 바로 이동하고 여러 곳이면 선택한다. |
| 명세를 바꾸면 어디까지 살펴봐야 하나 | `:RattleImpact`, `:RattleImpact!` | 직접 사용처와 여러 선언을 거치는 경로를 구분한다. |
| 컴파일러는 어떻게 읽었나 | `:RattleStatus`, `:RattleCheck` | 설정 여부를 먼저 보고 실제 검사 결과를 확인한다. |
| 어떤 메서드를 호출하나 | 함수 이름에서 `:RattleCalls` | function은 직접 호출, impl은 구체 구현, trait은 인터페이스의 메서드다. |
| 매크로가 무엇을 만들었나 | `:RattleExpandMacro` | 본문 매크로는 함수 이름에서, 항목 매크로는 호출 위치에서 본다. |

## 실습 1 · 덧셈에서 증명으로

예제는 [upstream의 고정 버전](https://github.com/anthropics/rattle/tree/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/tests/programs/vec/app)을 사용한다. 줄 번호는 이 버전을 기준으로 한다.

```sh
nvim +47 ~/projects/rattle/rattle/tests/programs/vec/app/src/main.rt
```

1. `:RattleInfo`로 오른쪽 창을 연다. `Node::sum`의 사전조건은 `specs.sum self.now < 256`이고 사후조건은 `result ≡ specs.sum self.now`이다. 반환형은 `u8`이다.
2. 47행의 `total += self.children.at(index).sum()`에서 ▶ 표시가 `overflow_add-total`을 가리킨다. 이 필드는 합이 표현 범위에 들어가는 이유를 다룬다. 전체 합의 상한을 지금까지의 부분합과 다음 자식의 합에 연결하는 과정이 필요하다.
3. `:RattlePin`으로 창을 고정하고 48행 `index += 1`로 내려간다. 이전 후보를 읽은 뒤 `:RattlePin`을 다시 실행하면 `overflow_add-index`로 바뀐다. 두 덧셈이 사용하는 근거가 다르다.
4. `Ctrl-w l`로 오른쪽 창에 들어가 원하는 항목에서 Enter를 누른다. 각각 `proofs/Nodes.antt` 70행과 71행으로 간다. 원래 창에서는 `Ctrl-o`로 돌아간다. 패널에서 `p`는 고정 전환, `q`는 닫기다.
5. `:RattleInvariant`로 `proofs/Invariants.antt`의 조건을 본다. 루프 시작의 `init`, 한 바퀴 뒤의 `preserved`, 종료를 위한 `smaller`를 나눠 읽는다.

이름이 겹치거나 증명 파일이 없으면 연결이 비어 있을 수 있다. ▶ 표시와 설명은 소스 이름에 기반한 안내다. 검증 여부는 upstream 증명 빌드로 확인한다.

## 실습 2 · 명세 변경 전 영향 확인

`specs/Lib.antt`에서 `total` 선언으로 이동해 `:RattleImpact!`를 실행한다. 예를 들어 다음 경로를 선택한다.

```text
total → sum → impl Node::sum → overflow_add-total
```

왼쪽부터 명세 선언, 이를 사용하는 명세, 계약이 그 명세를 참조하는 Rattle 함수, 해당 함수의 증명 필드다. Rattle의 너비 우선 탐색이 한 선언까지의 최단 경로 하나를 고른다. 목록은 변경 후 깨질 증명 전체를 보장하지 않는다.

## 실습 3 · 컴파일러가 선택한 호출 따라가기

1. [드라이버 설정](design.md#compiler-session)을 마친 뒤 같은 예제에서 `:RattleStatus`와 `:RattleCheck`를 차례로 실행한다. 첫 요청에서만 컨테이너가 시작된다.
2. 40행의 함수 이름 `sum`에 커서를 두고 `:RattleCalls`를 실행한다. `vec::impl-Vec-T::len`, `vec::impl-Vec-T::at`, `app::impl-Node::sum`을 확인한다.
3. 47행의 `at`에서 `K`로 컴파일러가 선택한 경로를 확인한다. `:lua vim.lsp.buf.definition()` 또는 설정한 `gd`로 외부 crate의 `vec/src/lib.rt` 69행을 연다.
4. 현재 crate의 편집 내용은 저장 전에도 전송된다. 편집하면 기존 컴파일러 결과가 무효화된다. 다시 `:RattleCheck`를 실행한다. 다른 crate의 변경은 저장한 뒤 검사한다.

검사에 실패하면 오류 위치에서 `:lua vim.diagnostic.open_float()`로 진단을 읽는다. `configured`는 실행 경로 설정을 뜻한다. Docker 데몬과 바이너리의 실제 동작은 `:RattleCheck`로 확인한다.

## 실습 4 · AnTT 목표 확인

독립 AnTT 프로젝트의 `src/Lib.antt`에서 다음 예제를 연다.

```text
data Bit : Type 0 where
  off : Bit
  on : Bit

flip : Bit → Bit
flip off = on
flip on = ?goal
```

마지막 줄에서 `:RattleInfo`를 열면 upstream 검사기가 보낸 `⊢ Bit`가 보인다. `?goal`을 `off`로 바꾸면 진단이 사라진다. `on`도 같은 타입이므로 목표를 채웠다는 사실만으로 반전 동작까지 입증되지는 않는다. Rattle의 생성 모듈에 의존하는 증명 파일은 독립 AnTT 프로젝트와 검사 환경이 다르다.
