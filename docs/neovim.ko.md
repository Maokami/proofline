# Sidefang으로 Rattle과 AnTT 읽기

[설치 없이 체험하기](https://maokami.github.io/sidefang/) · [영문 소개](../README.md) · [설치](guide.md#install) · [기존 Proofline 설정](migration.md)

루프 안에서 자식 노드의 값을 더할 때 `u8`의 범위를 넘지 않는다는 걸 어떻게 알 수 있을까? Sidefang은 Rattle의 `+=` 연산에서 컴파일러가 요구한 조건을 보여주고, 그 조건을 증명하는 AnTT 코드로 안내한다.

**Docker 없이 먼저 써 보기**  Node.js 20 이상과 Neovim 0.11 이상이 있으면 [저장소의 데모](../README.md#try-it-locally)를 실행해 보자. Sidefang 자체의 Rattle 계약에서 `gd`를 누르면 AnTT에 정의한 `merge`로 이동한다. `Ctrl-O`로 돌아오고 `:qa`로 닫는다. 아래 화면의 실제 목표와 가정을 보려면 [컴파일러 도구](guide.md#compiler-goals)와 [드라이버](design.md#compiler-session)를 설치한다.

**브라우저에서 목표 네 개 살펴보기**  [예제](https://maokami.github.io/sidefang/#overflow_add-total)에서 `at`, `sum()` 두 번, `+=` 순으로 눌러 보자. 오른쪽에 표시된 가정 수가 11개, 12개, 12개, 13개로 바뀐다. 마지막 단계에서 `sum`의 반환값과 사후조건을 쓸 수 있게 된다. 브라우저에서는 저장한 컴파일러 결과를 바탕으로 Sidefang의 Rattle 엔진이 증명 필드를 찾고 가정의 차이를 계산한다. 증명을 새로 검사하려면 아래 실습을 따라 한다.

![Neovim의 왼쪽 위 Rattle 구현, 왼쪽 아래 AnTT 답안, 오른쪽 Infoview](workbench.png)

위 화면은 upstream의 `vec` 예제를 Neovim으로 열고 실제 UI가 보낸 글자와 색을 그린 것이다. 47행에는 목표가 네 개 있다. 커서가 가리키는 덧셈 하나에 해당하는 목표는 그중 한 개다.

## 구조

```mermaid
flowchart TD
  editor["Neovim · .rt와 .antt"] --> ui["Lua · 명령, Infoview, 팝업"]
  ui --> host["TypeScript LSP · 열린 버퍼, 위치 변환, 소스 인덱스"]
  host --> wasm["Rattle → Wasm · 이름 연결, 영향 탐색, 목표 비교"]
  wasm --> links["소스에서 추정한 계약과 증명 위치"]
  host -->|명시적 검사| driver["Rattle · Linux 증분 컴파일러 세션"]
  host -->|RattleGoals| trial["Docker · Rattle theorem --trial"]
  host -->|RattleVerify, RattleTry| theorem["새로운 crate 정리 검사"]
  theorem --> outcome["현재 입력의 결과 또는 임시 답안의 결과"]
  trial --> reader["Rattle goal-reader · 목표별 가정 복원"]
  reader --> view
  driver --> facts["타입 오류, 호출 대상, 연산 범위, 매크로 확장"]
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
| 구현과 증명을 같이 볼 수 있나 | `:RattleWorkbench` | 대응하는 두 파일과 Infoview를 나란히 연다. |
| 구멍을 채울 식이 맞는지 궁금하다 | `:RattleTry` | 임시 복사본의 구멍을 채워 정리를 검사한다. |
| 지금 어떤 식을 증명해야 하나 | `:RattleGoals` | 컴파일러가 이 줄에 생성한 목표와 각 목표에서 쓸 수 있는 가정을 본다. |
| 작성한 증명을 적용하면 무엇이 남나 | `:RattleGoals!` | 기존 증명까지 넣고 다시 검사해 이 줄에서 보고된 목표를 본다. |
| 증명이나 루프 조건으로 갈 수 있나 | `:RattleProof`, `:RattleInvariant` | 한 곳이면 바로 이동하고 여러 곳이면 선택한다. |
| 전제조건이나 불변식을 고치면 어떤 증명을 다시 봐야 하나 | `\R` 또는 `:RattleRevisit` | 같은 함수의 답안으로 이어지는 참조 경로를 고른다. |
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

### 선택 설치 · 컴파일러가 생성한 목표 보기

위 실습에서 사용한 소스 탐색은 Docker 없이도 된다. 실제 증명 목표를 보려면 Docker를 시작하고 `docker info`가 동작하는지 확인한다. 첫 설치에는 `curl`, `zstd`, `tar`와 인터넷 연결이 필요하다. Node.js 20 이상과 Neovim 0.11 이상을 준비한 뒤 **Sidefang 저장소 루트**에서 실행한다. 예제는 위 버전의 Rattle 저장소를 `~/projects/rattle`에 받아 둔 경우다.

```sh
npm ci --ignore-scripts --include=dev
npm run build
docker pull --platform linux/amd64 debian:bookworm-slim
export SIDEFANG_TOOLCHAIN="$HOME/.local/share/rattle-lsp/toolchains/3237c1496"
bash tools/install-goals.sh "$SIDEFANG_TOOLCHAIN"
export SIDEFANG_WORKSPACE="$HOME/projects/rattle/rattle"
nvim -u "$PWD/nvim.lua" +47 "$SIDEFANG_WORKSPACE/tests/programs/vec/app/src/main.rt"
```

설치 스크립트는 Linux x86-64용 도구 모음의 체크섬을 확인하고 Rattle로 작성한 `goal-reader`와 `field-reader`를 빌드한다. `SIDEFANG_WORKSPACE`는 외부 crate를 디스크에서 읽을 때 기준이 되는 신뢰할 수 있는 Bazel 작업 공간이다. 이 예제에서는 `app`의 의존성인 `vec`을 찾는 데 쓴다. 평소 Neovim 설정으로 사용할 때도 두 환경 변수를 설정한 셸에서 Neovim을 시작한다. 행 단위 목표는 이 설정만으로도 볼 수 있다. 정확한 연산 범위까지 보려면 [같은 버전의 드라이버](design.md#compiler-session)를 설정한다. 구버전에서 올릴 때는 호스트를 빌드하고 `tools/install-goals.sh`를 다시 실행해 리더 두 개도 갱신한다.

### 구현과 증명을 나란히 두기

1. `src/main.rt` 47행의 `+=`에 커서를 놓고 `\w`를 누른다. 위쪽에 구현, 아래쪽에 `proofs/Nodes.antt` 70행, 오른쪽에 Infoview가 열린다. 첫 계산에는 시간이 걸릴 수 있다.
2. 48행 `index += 1`로 이동한다. 아래쪽 창은 그 연산에 대응하는 71행을 가리킨다. 다시 47행에서 `.sum()`에 커서를 놓으면 재귀 호출의 조건을 읽을 수 있다. 한 호출에 여러 답안이 연결될 때 `\w`로 새 작업 화면을 열면 답안을 고르는 목록이 나온다.
3. `Ctrl-w j`로 증명 창에 내려간다. `sum-requires`와 `overflow_add-total` 사이를 오가면 원래 구현의 대응 연산도 따라 움직인다. 자동 이동은 Sidefang이 만든 쌍에서 현재 열려 있는 두 파일 사이에만 적용된다.
4. `\p`로 현재 패널을 고정하면 따라가기를 멈춘다. `\w`를 다시 누르면 Sidefang이 연 창들을 정리한다. 기존 창, 고정한 패널과 저장하지 않은 편집 내용은 유지한다.

연산 위치나 답안이 모호하면 자동 이동을 생략할 수 있다. 먼저 `\g`로 해당 함수의 목표를 확인하고 `\f`로 답안 후보를 찾아본다.

### 첫 화면에서 읽을 것

47행의 `+=`를 선택하면 `overflow_add-total · 4 / 4`가 맨 위에 보인다. 4는 이 줄에서 컴파일러가 보고한 네 번째 목표라는 뜻이다. 완료한 증명의 수와는 관계가 없다.

- **Referenced fields**는 현재 답안이 직접 쓴 필드다. `known.requires`와 `known.sum.ensures.value`를 확인한다. **Assumptions**를 펼치면 그 시점의 가정을 모두 볼 수 있다.
- **Helper candidates**에서 `with_this_child`를 확인한다. `D`로 직접 참조만 열고 이 이름 위에서 Space를 누르면 다음 단계가 펼쳐진다. `sum_from-next`나 `known.loop-index.invariant`에서 Enter로 선언을 연다. 이 경로는 소스에서 찾은 후보이며 증명 커널의 의존성 기록은 별도다.
- **Answer**의 짧은 미리보기에서 Enter를 누르면 답안으로 이동한다. `Typed result · cached or shared`는 앞서 얻은 타입 검사 결과를 재사용했다는 뜻이다. 드라이버 프로세스의 상태는 `:RattleStatus`에서 확인한다.
- 패널의 `v`는 같은 서버에 연결된 `src/main.rt` 또는 `src/lib.rt`를 통해 새 crate 정리 검사를 요청한다. 고정한 화면이 편집 후 `Stale view`로 표시되면 `p`로 추적을 재개한다.

### 증명에 쓴 이름이 실제 증명 항에도 남을까?

[같은 버전의 AnTT](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/antt/README.md#getting-started)를 빌드한다. Neovim을 시작하기 전에 `antt`를 PATH에 넣거나 `ANTT_BIN`에 실행 파일의 절대 경로를 지정한다.

1. 47행에서 연 패널에서 `E`를 누른다. 현재 편집 내용으로 새 검사를 실행하므로 몇 초가 걸린다.
2. `overflow_add-total`의 `with_this_child`에 `written 1`과 `printed 1`이 보인다. Space로 펼치면 이 보조 정리에서 참조하는 `sum_from-next`로 이동할 수 있다.
3. `Nodes.antt` 76행으로 옮긴다. 패널이 `loop-index-preserved`로 바뀌면 다시 `E`를 누른다. 한 번 작성한 이름이 AnTT가 출력한 증명 항에는 두 번 등장한다.
4. `D`로 닫는다. 소스에 직접 적힌 이름만 빠르게 탐색할 때도 `D`를 쓴다.

`printed 0`은 해당 항에서 그 정의가 한 번도 나타나지 않았다는 뜻이다. 검사가 실패하거나 `known.requires`처럼 정의 하나와 대응할 수 없는 경우에는 횟수를 알 수 없다. 이 수치로 보조 정리가 반드시 필요한지, 전술이 어떤 순서로 실행됐는지는 판단할 수 없다. crate 전체 검사는 `v`로 따로 요청한다.

### 선택 실험 · 컴파일러가 목표를 만든 문장으로 돌아가기

기본 설치에서는 `D`로 소스의 참조를 따라가고 `E`로 AnTT가 출력한 증명 항을 볼 수 있다. `O`는 [별도로 빌드한 실험용 컴파일러](research/compiler-origins.md)가 필요하다. 배포 파일에는 이 컴파일러가 들어 있지 않다.

1. `proofs/Nodes.antt` 70행의 `overflow_add-total`에서 `:RattleWorkbench`를 열고 오른쪽 패널에서 `O`를 누른다. 현재 버퍼로 두 번 검사하므로 시간이 걸린다.
2. `Compiler origin`에서 컴파일러가 기록한 문장 번호, 목표, 가정을 확인한다. 같은 이름이 반복돼도 바인더 번호와 순서를 유지한다. `Answer route`는 생성기가 선택한 경로다. 증명 성공 여부는 `v`로 따로 확인한다.
3. `Statement span`에서 Enter를 누르면 `src/main.rt` 47행의 덧셈 문장으로 돌아간다. `Expansion site`는 매크로 호출 범위, `Enclosing span`은 여러 줄을 감싼 범위다. 위치를 확인할 수 없으면 링크가 나오지 않는다. `D`로 닫는다.

### 실습 1 이어서 · 같은 줄에 있는 네 가지 목표 읽기

1. 47행의 `+=`에 커서를 놓고 `:RattleGoals`를 실행한다. `Checking line 47…`이 보이면 잠시 기다린다. `generated goals` 모드는 기존 풀이를 제외하고 루프 불변식 등 필요한 입력을 유지해 해당 함수의 목표를 생성한다.
2. 첫 목표 `overflow_add-total`에서 `⊢` 오른쪽을 읽는다. 아래는 목표와 관련 가정만 추린 예다.

   ```text
   Goal overflow_add-total
   ⊢ (loop-index.total + sum.result) < (2 ^ 8)
   …
   requires : ⟦specs.sum self.now < 256⟧ where self = args.self
   loop-index-test : { is : loop-index.index < len.result; }
   ```

   `loop-index.total`은 덧셈 직전의 누적값이고 `sum.result`는 이번 자식 노드의 합이다. 둘을 더해도 256보다 작아야 한다. `Given`에는 불변식과 종료 척도처럼 증명에 주어진 선언이, `Assumptions`에는 이 시점에 사용할 수 있는 사실이 나온다. 전체 합의 상한을 부분합에 적용하려면 `loop-index`의 불변식과 자식의 `sum`이 보장한 결과를 함께 살펴본다.
3. 같은 줄의 나머지 목표도 읽는다. `at-requires`는 인덱스 범위, `sum-requires`는 재귀 호출의 사전조건, `sum-smaller`는 재귀 호출에서 크기가 감소하는 조건이다. 각 호출이 끝나야 그 결과를 쓸 수 있으므로 목표마다 가정이 다르다. 아래쪽 `inferred links`는 증명 파일로 이동할 때 쓰는 후보 목록이다.
4. 48행으로 이동하면 `⊢ (loop-index.index + 1) < (address_space target)`이 보인다. 이번에는 인덱스가 대상 플랫폼의 주소 범위 안에 있어야 한다. 50행의 `returns`에서는 루프를 빠져나왔으므로 루프 본문에서 얻은 `sum` 결과는 가정에서 사라진다.
5. 47행으로 돌아가 `:RattleGoals!`를 실행한다. `remaining goals` 모드에서는 작성한 증명을 포함한다. `No goals reported`는 이번 시험 실행에서 이 줄에 보고된 목표가 없다는 뜻이다. 전체 프로젝트의 증명 성공 여부는 별도로 확인한다.

두 모드 모두 창을 닫을 때까지 커서를 따라간다. `:RattlePin`으로 잠시 고정하거나 `:RattleInfo`로 닫는다. 다시 `:RattleInfo`를 열면 소스 탐색만 켜진다. `Trial failed`가 뜨면 패널의 오류 내용과 Docker 상태를 확인하고 의존성을 수정했다면 저장한 뒤 다시 실행한다.

### 빠진 답안 한 줄부터 시작하기

1. `proofs/Nodes.antt`의 70행에서 `overflow_add-total = …;` 한 줄을 지우고 저장하지 않는다. 실습할 때는 다른 편집이 없는 버퍼에서 시작한다.
2. `src/main.rt` 47행의 `+=`로 돌아가 `\w`를 누른다. 컴파일러가 이 연산을 식별하고 기존 공개 답안 레코드가 하나로 정해지면 삽입 위치와 초안이 보인다.
3. 첫 선택지 `Keep unchanged`를 고르면 내용이 그대로 유지된다. 두 번째 선택지를 고르면 레코드 끝에 `overflow_add-total = ?goal;`이 추가된다. 기존 답안의 순서를 바꾸거나 파일을 저장하지 않는다.
4. 아래 창으로 이동한다. 커서가 `?goal`에 놓이면 `\G`로 필요한 타입을 확인한다. 이 구멍은 필드 전체를 대신하므로 이미 `λ known.`이 있는 답안 안쪽의 구멍과 요구하는 타입이 다를 수 있다.

미리보기 후 버퍼 내용이나 커서, LSP 연결, 삽입 대상이 바뀌면 초안을 폐기한다. 답안의 위치가 모호하거나 지원하는 레코드 모양과 다르면 목표만 읽을 수 있다.

### 답안에서 가정과 목표 확인하기

`proofs/Nodes.antt`에서 70행 `overflow_add-total`의 본문으로 이동해 `\g`를 누른다. 이때 사용할 수 있는 가정은 13개다. 65행 `sum-requires`에는 12개만 있다. 재귀 호출을 하기 전에는 결과에 대한 `sum` 가정을 아직 쓸 수 없기 때문이다.

답안을 편집하면서 `known.` 뒤에서 자동 완성 목록을 연다. Neovim 기본 완성은 삽입 모드에서 `Ctrl-x Ctrl-o`다. 70행에서 `known.sum.ensures.`까지 입력하면 `value`가 후보로 나온다. 필드에서 `K`를 누르면 타입을 볼 수 있다. 이 기능은 이미 계산한 해당 목표의 가정만 읽는다. 완성이나 hover만으로 컨테이너를 시작하지 않는다.

#### 구멍 하나를 직접 채우기

다음 실습에서는 원본을 저장할 필요가 없다. 70행의 `λ known.` 다음부터 세미콜론 직전까지를 `?goal`로 교체한다.

```text
overflow_add-total = λ known. ?goal;
```

1. `?goal`에서 `\G`를 누른다. 검사기가 요구하는 식은 `known.loop-index.total + known.sum.result < 256`이다. 가정 이름은 현재 답안의 바인더인 `known` 아래에 있다.
2. `:RattleTry refl`을 실행한다. 이 식으로 부등식을 증명할 수 없으므로 검사가 실패한다. 입력하던 구멍은 그대로 남는다.
3. `\T`를 누르고 아래의 식을 한 줄로 입력한다. 임시 복사본에서 이 식을 넣고 crate 정리를 새로 검사한다.

   ```text
   omega only (with_this_child known.at-sum-requires, known.requires, known.sum.ensures.value)
   ```

4. 통과한 식을 적용하려면 `:RattleTry!`를 실행해 같은 식을 넣는다. 다시 통과해야 현재 버퍼의 구멍만 교체한다. 파일 저장은 직접 한다. 응답이 오기 전에 파일, 커서 또는 LSP 연결이 바뀌면 편집을 버린다.
5. 다른 구멍이나 오류가 있으면 식이 적합해도 전체 검사가 실패할 수 있다. 임시 입력으로 받은 결과는 원래 버퍼의 검증 표시로 쓰지 않는다.

#### 두 구멍을 오가며 한 식씩 검사하기

이번에는 원본으로 돌아가 70행과 71행에서 각각 `λ known.` 뒤의 식만 `?target`, `?other`로 바꾼다. 끝의 세미콜론은 남겨 둔다. 파일을 저장할 필요는 없다.

1. `?target`에서 `\G`를 누른다. 패널의 **Hole 1 / 2** 아래에서 덧셈의 상한을 읽는다.
2. `\n`을 누르면 71행으로 이동한다. 이제 필요한 것은 인덱스를 1 증가시켜도 범위를 벗어나지 않는다는 증명이다. `\N`으로 돌아온다. 패널 안에서는 `]h`와 `[h`를 쓴다.
3. `\L`을 누르면 현재 범위의 이름이 먼저 나오고, 같은 파일에서 앞서 선언한 보조정리가 이어진다. `with_this_child _`를 고르면 인자를 직접 입력하고 검사할 수 있다. 이 목록은 소스에서 찾은 후보이므로 실제 타입은 검사 결과에서 확인한다.
4. 70행에서 `:RattleTry known.requires`를 실행한다. **Diagnostic at candidate**는 후보 식과 겹치는 위치에 검사기가 오류를 보고했다는 뜻이다.
5. 70행의 원래 식을 `\T`로 시험한다. **Only other holes reported**가 나오면 이번 검사에서 다른 구멍만 보고됐다는 뜻이다. 검사기가 이 식을 끝까지 확인했는지는 알 수 없다. **Candidate inconclusive**는 보고가 불완전하거나 현재 식에 귀속하기 어려운 경우다. 이 세 경우에는 `:RattleTry!`도 버퍼를 바꾸지 않는다.

구멍 목록은 이번 검사에서 실제로 보고된 범위만 포함한다. 다른 함수나 검사기가 도달하지 못한 식에는 구멍이 더 있을 수 있다. 내용을 편집했다면 `\G`로 다시 확인한다. [ADR 0004](adr/0004-candidate-evidence.md)에 이 구분을 정한 실험과 이유를 기록했다.

### 패널에서 증명 근거 찾기

47행에서 `:RattleGoals`를 다시 실행하고 `Ctrl-w l`로 패널에 들어간다. 아래 키는 패널 안에서만 동작한다.

47행에서 재귀 호출의 사전조건과 덧셈의 범위 조건을 비교해 보자. 패널에서 `sum-requires`를 펼치고 `d`를 누르면 이 목표가 비교 기준이 된다. `]g`나 `[g`로 `overflow_add-total`을 선택한다. 두 목표는 가정 12개를 공유한다. 덧셈 쪽에만 보이는 `sum`을 Enter로 펼치면 재귀 호출의 반환값, 사후조건, 값의 범위를 읽을 수 있다.

`Common`을 펼치면 두 목표에 공통으로 주어진 항목을 볼 수 있다. `Given`과 `Assumptions`를 따로 비교하며, 같은 문자열이 여러 번 나오면 횟수도 구분한다. 이 화면만으로는 증명에 어떤 가정을 실제로 썼는지 알 수 없다. `d`를 다시 누르거나 새 목표 응답을 받으면 비교가 끝난다. `p`는 비교 화면 전체를 고정한다.

| 패널 키 | 47행에서 해 볼 일 |
| --- | --- |
| `t` | 함수의 목표를 소스 순서로 보고 하나를 선택한다. `+sum`은 직전 항목에 없던 이름이 나타났다는 뜻이다. 50행에서는 루프 안에서만 쓰던 가정이 사라진다. |
| `D` | 직접 참조를 열고 `with_this_child`에서 Space를 눌러 `known.loop-index.invariant`와 `sum_from-next`를 따라간다. Enter로 해당 위치를 연다. |
| `r` | `overflow_add-total`을 펼친 뒤 `known.sum.ensures.value`를 고르면 `proofs/Nodes.antt` 70행의 해당 참조로 이동한다. |
| `K` | `sum-requires`의 `at.result`에 커서를 놓으면 `at` 레코드 전체를 확인할 수 있다. |
| `gd` | `specs.sum`에서 실행해 `specs/Lib.antt`의 `sum : Node → ℕ` 선언을 찾는다. 같은 이름의 후보가 여러 개면 직접 고른다. |
| `s`, `S` | `s`는 현재 목표와 단어를 공유하는 선언을 찾는다. `S`를 누르고 `with_this_child`를 입력하면 이름이나 서명에 해당 문자열이 들어가는 선언을 찾는다. |

`S`에서 `type: Node → ℕ`을 입력하면 `specs/Lib.antt`의 `sum`을 찾는다. `conclusion: _ ≡ sum _`은 화살표 뒤의 결론 모양을 비교해 `with_this_child`를 찾는다. `_`는 임의의 부분식이고 `?x ≡ ?x`처럼 같은 이름을 반복하면 같은 구조가 양쪽에 나와야 한다. 검색은 소스에 쓰인 타입의 일부 구문을 분석한다. 정의를 펼쳐 동등성을 판정하거나 찾아낸 보조정리의 적용을 보장하지 않는다.

`t`의 순서는 소스 행 기준이며 같은 행 안에서는 컴파일러 출력 순서를 따른다. 실행 경로나 증명 완료 순서를 뜻하지 않는다. `r`은 하나의 답안 필드를 식별할 수 있을 때 소스에 적힌 `known.*`와 이름으로 찾은 도우미 후보를 표시한다. 전술이 내부에서 선택한 근거나 커널의 의존성은 알 수 없다. 검색은 현재 crate의 AnTT 선언을 대상으로 하며, 후보가 목표에 적용되는지는 따로 확인해야 한다.

두 탭에서 같은 프로젝트를 열었다면 한쪽에서 `p`로 이전 결과를 고정해 두고 다른 쪽에서 다시 검사해 보자. 다음 조회에서 BUILD, 의존성, 컴파일러나 논리 모듈 목록(`logic.hashes`)의 변경을 감지하면 기존 검증 표시가 사라지고 오래된 패널에 `Stale view`가 뜬다. `p`로 고정을 풀고 목표를 다시 조회한 뒤, 현재 crate의 정리 검사가 필요할 때 패널에서 `v`를 누른다.

패널의 `reused`는 같은 계산을 공유하거나 저장된 결과를 재사용했다는 뜻이다. 일반 증명 답안만 수정하면 생성 목표를 재사용할 수 있다. `Invariants`, `Impls`, 명세, 보조정리, Rattle 소스 또는 입력 의존성이 바뀌면 다시 계산한다. `:RattleGoals!`는 변경된 답안을 반영하고 `:RattleVerify`는 항상 새로 검사한다.

이미 불러온 함수에서 커서를 움직이는 시간과 답안을 고쳐 새 진단을 받는 시간은 별개다. 전자는 [커서 이동 실험](research/check-latency.md)에서 수십 밀리초가 걸렸다. 후자는 의존성을 재사용해도 검사에 수 초가 걸릴 수 있다. [편집 후 진단 실험](research/incremental-checking.md)과 [#37](https://github.com/Maokami/sidefang/issues/37)에서 재현 방법과 남은 작업을 확인할 수 있다.

### 단축키와 왼쪽 막대 읽기

명령 이름이 기억나지 않으면 소스 창에서 `\`를 누른 뒤 Space를 누른다. 목록에서 원하는 동작을 고르면 바로 실행된다. `\o`로 패널에 들어가고 Tab으로 돌아온다. 패널 안에서는 접두사 없이 `?`를 누른다. 전체 목록은 [단축키 치트시트](../doc/sidefang.txt) 또는 `:help sidefang`에서 볼 수 있다. 수동 설치 시 저장소 루트에서 `:helptags doc`을 한 번 실행한다.

기본 접두사는 `\`이다. `\?` 또는 `:RattleKeys`로 현재 버퍼에서 쓸 수 있는 키를 확인한다. 기존 매핑은 유지한다.

| 키 | 동작 |
| --- | --- |
| `\?`, `\<Space>`, `\o` | 현재 단축키, 실행 메뉴, 패널로 이동 |
| `\i`, `\p`, `\k` | Infoview 열기·닫기, 고정·해제, 팝업 |
| `\w`, `\T` | 구현·증명 창 열기와 닫기, 구멍에 넣을 식 미리 검사하기 |
| `\n`, `\N`, `\L` | 다음·이전 구멍으로 이동하기, 이름과 보조정리 후보를 골라 검사하기 |
| `\g`, `\G`, `\v` | 생성된 목표, 풀이 적용 후 남은 목표, crate 정리 검사 |
| `\[`, `\]` | 같은 함수에서 목표가 있는 이전 줄, 다음 줄 |
| `\r`, `\f`, `\l` | 관련 선언, 증명, 루프 불변식 |
| `\a`, `\A` | 직접 영향, 간접 영향까지 확인 |
| `\c`, `\t`, `\m`, `\s` | 타입 검사, 호출 대상, 매크로 전개, 상태 |

소스 창에서 `\]`를 누르면 47행에서 48행으로, 한 번 더 누르면 50행으로 이동한다. `\[`로 이전 목표가 있는 줄에 돌아간다. 같은 줄에 목표가 여러 개면 패널의 `]g`와 `[g`로 골라 읽는다.

47행의 `+=`, `at`, `sum` 사이에서 커서를 옮기면 해당 연산의 목표를 우선 표시한다. 타입 검사를 거친 연산의 위치와 컴파일러가 보고한 목표의 파일·함수·행·이름이 일치하면 해당 범위에 밑줄이 생긴다. 줄 끝의 `1 generated`는 이 연산에서 생성된 목표가 하나라는 뜻이다. `none reported with answers`는 답안을 포함한 시험에서 해당 연산의 목표가 보고되지 않았다는 뜻이다. 행이 없는 목표와 `by hand` 증명 의무도 패널에 남기며, 행 번호를 임의로 붙이지 않는다. 같은 연산이 반복되어 구별할 수 없거나 커서가 공백이나 주석에 있으면 특정 연산을 추정하지 않는다. `Ctrl-w l`로 패널에 들어가 `]g`와 `[g`로 목표를 바꾼다. Enter로 긴 식이나 가정 목록을 펼친다. 컴파일러가 반례를 주면 목표 아래에 표시한다.

같은 `sum()` 호출에도 사전조건인 `sum-requires`와 재귀 감소 조건인 `sum-smaller`가 따로 있다. `\w`로 `sum-smaller`를 고른 뒤 답안 창에서 다시 소스 창으로 돌아오면 같은 목표를 읽을 수 있다. 매크로의 두 연산이 같은 호출 범위에 겹치면 줄만 표시한다. 예를 들어 `macros/src/main.rt` 44행의 `let_double!`에서는 하나의 덧셈을 임의로 고르지 않는다.

패널 제목의 `snapshot` 번호는 현재 서버가 읽은 입력 묶음을 식별한다. 같은 번호에서 커서를 옮겨도 앞서 성공한 crate 정리 검사는 유효하다. 이때 새 연산의 목표와 `Crate theorem current`가 함께 보일 수 있다. 코드를 수정하면 검증 표시가 사라진다. 외부에서 의존성이나 BUILD 파일을 바꾼 경우 다음 검사 요청 때 변경을 확인한다. 서버를 다시 시작하면 번호가 처음부터 시작한다.

왼쪽 막대는 테마의 진단 색을 따른다. 경고색은 검사 요청 중인 범위, 정보색은 목표가 생성된 줄, 오류색은 풀이를 적용해도 목표가 남은 줄이다. `src/main.rt` 또는 `src/lib.rt`에서 `\v`를 누르면 `:RattleVerify`가 새 정리 파일을 실제로 생성한 뒤에만 성공색이 나타난다. 이 표시는 해당 시점의 crate 전체에 대한 결과다. 외부 의존성의 계약을 가정하며, 계약이 없는 함수 등 컴파일러가 제외한 코드와 최종 실행 파일은 보증하지 않는다. 외부에서 파일을 바꿨다면 다시 검사한다. 신뢰한 작업 공간 밖의 `detached snapshot`은 BUILD 설정과 지역 의존성을 읽지 않으며 성공색도 표시하지 않는다. 지원하는 BUILD 규칙과 캐시는 [의존성 안내](trial-dependencies.md)에서 확인할 수 있다.

## 실습 2 · 명세 변경 전 영향 확인

`specs/Lib.antt`에서 `total` 선언으로 이동해 `:RattleImpact!`를 실행한다. 예를 들어 다음 경로를 선택한다.

```text
total → sum → impl Node::sum → overflow_add-total
```

왼쪽부터 명세 선언, 이를 사용하는 명세, 계약이 그 명세를 참조하는 Rattle 함수, 해당 함수의 증명 필드다. Rattle의 너비 우선 탐색이 한 선언까지의 최단 경로 하나를 고른다. 목록은 변경 후 깨질 증명 전체를 보장하지 않는다.

### 전제조건과 루프 불변식에서 거꾸로 찾기

1. `src/main.rt` 41행의 `requires` 안에서 `\R`을 누른다. 저장하기 전에도 바뀐 내용을 읽는다. 이 전제조건을 직접 언급한 `sum-requires`와 `overflow_add-total`이 보인다.
2. `proofs/Invariants.antt` 28행의 `now.total`에서 같은 명령을 실행한다. 이번에는 네 개의 답안이 보인다. `with_this_child → overflow_add-total`을 고르면 `Nodes.antt` 70행이 열린다. 목록을 보는 사이 입력이 바뀌면 새로 선택해야 한다.
3. `\w`로 워크벤치를 열어 **Revisit**을 확인한다. Enter로 각 단계의 실제 사용 위치에 갈 수 있다. `with_this_child`가 불변식을 읽는 곳은 56행이고, 덧셈의 답안에서 이 보조 정리를 호출하는 곳은 70행이다.
4. 패널에서 `E`를 누르면 마지막 단계에 `printed 1`이 붙는다. 첫 단계의 `known.loop-index.invariant`는 소스에서 읽은 필드라 `source only`로 남는다. `src/main.rt`가 열린 상태에서 `v`로 crate 전체를 새로 검사한다.

Rattle의 너비 우선 탐색이 같은 함수 안에서 찾은 최단 경로를 답안마다 하나씩 보여 준다. 다른 crate, 모호한 선언, 암묵적 의존성은 빠질 수 있다. 목록이 비어 있어도 변경이 안전하다는 뜻은 아니다.

## 실습 3 · 컴파일러가 선택한 호출 따라가기

1. [드라이버 설정](design.md#compiler-session)을 마친 뒤 같은 예제에서 `:RattleStatus`와 `:RattleCheck`를 차례로 실행한다. 첫 요청에서만 컨테이너가 시작된다.
2. 40행의 함수 이름 `sum`에 커서를 두고 `:RattleCalls`를 실행한다. `vec::impl-Vec-T::len`, `vec::impl-Vec-T::at`, `app::impl-Node::sum`을 확인한다.
3. 47행의 `at`에서 `K`로 컴파일러가 선택한 경로를 확인한다. `:lua vim.lsp.buf.definition()` 또는 설정한 `gd`로 외부 crate의 `vec/src/lib.rt` 69행을 연다.
4. 현재 crate의 편집 내용은 저장 전에도 전송된다. 편집하면 기존 컴파일러 결과가 무효화된다. 다시 `:RattleCheck`를 실행한다. 다른 crate의 변경은 저장한 뒤 검사한다.

검사에 실패하면 오류 위치에서 `:lua vim.diagnostic.open_float()`로 진단을 읽는다. `configured`는 실행 경로 설정을 뜻한다. Docker 데몬과 바이너리의 실제 동작은 `:RattleCheck`로 확인한다.

## Sidefang 자체의 계약 검사하기

[컴파일러와 드라이버](guide.md#optional-rattle-compiler)를 설정한 후 Sidefang 저장소의 루트에서 다음 명령으로 연다. 이번에 여는 Neovim에서만 엔진을 검사 대상으로 지정한다.

```sh
SIDEFANG_WORKSPACE="$PWD/engine" nvim -u "$PWD/nvim.lua" engine/src/main.rt
```

1. `/fn cancel(`로 찾는다. `ensures`에서 `:RattleGoals`를 열고 `for x in base`로 내려가면 반복을 시작할 때 풀어야 할 `loop-x-init`이 보인다.
2. 소스에서 `:RattleInvariant`를 실행하고 `loop-x`를 고르면 `proofs/Invariants.antt`가 열린다. 이 가정은 현재 상태에서 남은 항을 처리한 결과가 처음부터 전부 처리한 결과와 같다는 뜻이다.
3. `:set hidden` 후 `now.state`를 `now.missing_state`로 바꾸고 저장하지 않는다. `:buffer src/main.rt`로 돌아가 `:RattleVerify`를 실행하면 없는 필드가 표시된다.
4. `:buffer Invariants.antt`에서 `u`로 되돌린다. 다시 소스에서 검사하면 현재 crate의 정리 표시가 생기고, 증명을 고치면 사라진다.

이 검사는 편집한 소스를 사용한다. 실행 중인 편집기의 Wasm 엔진은 별도로 다시 빌드해야 바뀐다. [검증 범위 표와 재현 절차](self-hosting.md)에서 확인할 수 있다.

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
