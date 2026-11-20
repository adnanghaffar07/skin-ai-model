# Extension points

The core is built so future features plug in without rewriting it.

| Future feature | Where it plugs in | What changes |
|---|---|---|
| Weather / UV / season | `Questionnaire` (rule inputs) takes optional fields; add a rule in `src/rules/rules.ts` | 1 optional field + 1 rule + tests |
| Budget | Product cards already carry `price` and `currency`; add a selector in `src/products/recommend.ts` | 1 function; safety rules unchanged |
| Company catalog database instead of web | Implement `ProductSource` (`src/products/types.ts`) over the existing `products`, `product_prices`, `product_media` tables | 1 new class; needs approval to read those tables |
| More markets / currencies | `Market` type and `CURRENCY` map in `src/products/check.ts` | data, not logic |
| Own trained scan model | Implement `AiProvider` (`src/providers/ai-provider.ts`) | 1 new class |
| Other embedding model / pgvector | `Embedder` interface, `MemoryStore`, draft SQL in `rag/sql/` | swap implementation |
| New questionnaire questions | `QuestionnaireAnswers` + `toRuleInputs` in `src/questionnaire.ts` | 1 optional field + 1 mapping line |
| New safety rule or catalog item | `src/rules/catalog.ts`, `src/rules/rules.ts` | data + tests |

Rule of thumb: the model describes and words things; code decides safety, eligibility, prices and sources.
