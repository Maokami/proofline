if exists('b:current_syntax') | finish | endif
syn keyword anttKeyword from use as mod pub where data record abbrev unfolding unfold unfoldable axiom instance let in elim ruleset
syn keyword anttTactic grind grind_qf omega simp rw grw cc search hlevel only first_of
syn keyword anttType Type ℕ ℤ
syn match anttOperator /[≡≢→≤≥λ↦⊎×]/
syn match anttHole /\%(^\|\s\)\zs?\S*/
syn match anttComment /--.*$/
syn region anttBlock start=/{-/ end=/-}/ contains=anttBlock
syn region anttString start=/"/ skip=/\\"/ end=/"/
hi def link anttKeyword Keyword
hi def link anttTactic Function
hi def link anttType Type
hi def link anttOperator Operator
hi def link anttHole Todo
hi def link anttComment Comment
hi def link anttBlock Comment
hi def link anttString String
let b:current_syntax = 'antt'
