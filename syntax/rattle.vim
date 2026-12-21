if exists('b:current_syntax') | finish | endif
runtime! syntax/rust.vim
syn keyword rattleContract requires ensures ghost total_if panics_only_if prove
syn keyword rattleProof result grind grind_qf omega simp rw elim
syn match rattleMath /[≡≢ℕℤ→≤≥λ↦⊎×]/
hi def link rattleContract Keyword
hi def link rattleProof Special
hi def link rattleMath Operator
let b:current_syntax = 'rattle'
