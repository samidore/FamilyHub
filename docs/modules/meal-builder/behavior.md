# Meal Builder behavior

## Household intent and constraints

The tool supports multiple adults and a young child without storing birthdays or identity details. The household prefers mild, low-oil, non-spicy shared food; adult heat is added after the child's portion is removed. Prefer one shared family dish over a separate child meal. Supported methods are braise, simmer, steam, roast, pan-sear, stir-fry, oven, air fryer, and Instant Pot; deep-frying is not used. Common equipment is a 9-quart Instant Pot, stovetop nonstick pan, strong-burner wok/iron pan, oven, and small air fryer.

Cooking path determines the meat method. Keep stir-fry, steam, roast, bake, pan-sear, and other identity-defining dry or quick routes. When a Recipe cooks/tenderizes its meat through a wet braise, stew, simmer, lu-style braise, casserole, or meat-soup phase, use the household 9-quart Instant Pot for that meat-cooking phase regardless of cut, tenderness, thickness, bone, or organ form. Set pressure time, release, liquid, and target texture for the Recipe. A separate stovetop reduction or late finish may follow pressure cooking.

For an Instant Pot Recipe with `finish_options`, the shared base cooks the meat to its target texture before Finish. Finish steps may add or change late flavor, dressing, coating, or reduction; they do not repeat the main meat-cooking/tenderizing phase.

Time is a workload signal, not an automatic hard filter. Candidate and Cook views show just one approximate total duration per Recipe (`meal_window_minutes`), from beginning preparation until serving. Include washing, cutting, marinating done on the day, preheating, Instant Pot pressure build/release, cooking, finishing, and required rests—not only active heat time. `elapsed_minutes` mirrors that estimate for compatibility; `active_minutes` remains internal. Long advance marination, thawing, or chilling is called out in the cooking steps and `advance_start_required` rather than being hidden inside the on-day estimate. Instant Pot pressure time, release, and liquid are Recipe-specific.

## Shared four-step flow

The Inventory step is one page with four display views: `冷藏` (default), `冷冻`, `冷藏+冷冻`, and `全部`. `冷藏` shows only live refrigerated stock; `冷冻` shows live frozen stock plus active thaw jobs; `冷藏+冷冻` shows all live refrigerated/frozen stock plus thaw jobs; `全部` also includes zero-stock visible Ingredients and exposes both applicable storage controls. Refrigerated FIFO stock is dated and independently editable; frozen stock is aggregate-only. Direct freezer Ingredients reuse ordinary inventory; thaw-required reserves enter ordinary inventory only after manual or automatic thaw completion. Manual `进入冷藏` transfers one unit per tap (or the remaining 0.5 unit), while automatic due completion transfers the full remaining thaw quantity.

1. **Inventory** — connected household users adjust categorized ingredient inventory. Counted items use half-unit quantities; presence-only staples/pantry items use a boolean presence value. Ingredients explicitly marked `inventory_freshness: fifo` also keep dated quantity batches. Additions on the same local calendar date merge into that date; additions on different dates stay separate. Aggregate decreases consume the oldest dated batch first. Inventory also accepts the reviewed Chat-assisted JSON contract in [`inventory-import.md`](inventory-import.md): parsing has no side effects, matched visible Ingredients can be removed or quantity-adjusted before import, unmatched items remain visible but unwritten, and a second confirmation is required before one additive transaction commits the retained rows. Inventory also shows a live reminder summary: each FIFO refrigerated Ingredient with batches older than its own `freshness_priority_days` is listed by name, the quantity in those older batches, and its oldest batch age. This is a priority-to-use signal, not a food-safety expiration date. Counted Ingredients with at least **4 units** across refrigerated and frozen stored inventory are separately marked `份数偏多` on their inventory card and in the summary, with refrigerated and frozen quantities shown independently; presence-only items are excluded. Frozen stock is not treated as FIFO-expiring. The Inventory view also exposes a fixed bottom category-jump bar generated from the rendered Starter sections. All visible categories fit without horizontal scrolling in two rows using compact display labels; choosing a category opens that inventory section and scrolls it into view without changing inventory. If meals are waiting in the checkout queue, counted hard/`one_of` ingredients reserved by those meals remain in real inventory but show their reserved and next-meal-available quantities.
2. **Recipes** — users set Protein and Vegetable planning targets, optional Staple, time preference, and Child mode; select available ingredients; then review ranked candidates. Every candidate shows its meal contributions and ingredients; a compact `构成` disclosure contains non-empty composition rows. The first `选择这道菜` tap opens an inline local draft instead of selecting the Recipe; fixed requirements are displayed, `one_of` requirements are single-select, and each referenced optional group renders as its own multi-select section such as `加点油水`, `加番茄`, `顺手焖`, or `汤里加`. An Ingredient already used by a hard or `one_of` requirement is not offered again as an optional. Recipes with `finish_options` also show one Finish choice with the default preselected; `serving_options` show one `none`/`rice`/`noodles` choice from the frozen available snapshot. Only `确认选择` commits the Recipe plus its bindings, Finish, serving, and planned optionals. A selected Recipe shows its planned composition and can reopen the same draft from `编辑`. The complete available-ingredient filter is wrapped in one overall fold that defaults closed whenever the Recipes view is entered; its compact summary keeps the selected-count visible, while opening it preserves the existing per-section folds and bulk controls. A new meal snapshots inventory **after** queued main-ingredient reservations, so an already-reserved counted main ingredient cannot be planned again unless another unit remains.
3. **Cook** — selected Recipes and their child-serving/adult-finish notes render in Cook View. Every selected Recipe has an always-visible `本次` block directly under the Recipe heading: current hard/`one_of` bindings are visible without opening anything, the resolved Finish name and Finish cook additions are shown, a selected serving is shown, every referenced optional group remains visible, selected optional members are emphasized, and an empty optional group explicitly says `不加`. Long cooking instructions may remain collapsed separately. The household can either continue to Checkout or choose `排队结算`.
4. **Checkout** — each selected Recipe gets its own Actual-composition card. The card starts from Plan, but the cook may switch a `one_of` choice, remove a planned optional, add an unplanned optional from current live inventory, switch/remove a planned serving, and adjust actual consumed quantities. Finish remains display-only and never creates an Actual inventory row. If earlier meals are queued and the current meal is already cooking, Checkout presents the queued meals plus the current meal together and the final confirmation aggregates all their Actual consumption. A queued-meal warning also exposes a direct `结算` action: when the next meal is still in Inventory/Recipes, that action checks out only the queued meals and preserves the unfinished current meal and its step. Confirm and commit atomically. Counted FIFO Ingredients are deducted from the oldest batch first in the same transaction. A stale meal or invalid quantity does not partially mutate inventory or batch metadata.

Below the selected Recipe list and its `编辑` controls, the Recipes step provides an optional free-text `本顿饭备注` for the entire meal, not for individual Recipes. The note is shared across household devices, remains when selected Recipes are reset, and is displayed above the Cook instructions. At Checkout, each queued/current meal shows only its own note. Queueing carries the note with that meal; completing checkout starts a new meal with an empty note. Notes do not affect recipe ranking, ingredients, or consumption.

`activeStep`, current meal status, selected Recipes, ingredient bindings, planned optionals, Recipe-scoped Checkout Actual drafts, current-meal freshness snapshot, and `pendingCheckoutMeals` are household state shared across connected devices. The page observes remote changes and reconciles unknown/archived IDs safely.

Inventory quantity/batches and current-meal availability/freshness are independent snapshots. Entering Recipes resnapshots the currently usable Ingredients and each FIFO Ingredient's oldest unreserved date. Later inventory edits, including bulk imports, do not rewrite the current meal's ingredient filter or freshness priority. Checkout always uses the latest live inventory for available Actual choices and validates/consumes the latest live inventory in its atomic transaction.

## Checkout queue and reservation semantics

- `排队结算` moves the cooking meal into `pendingCheckoutMeals` and immediately creates the next selectable meal. A previous uncompleted checkout therefore never blocks planning the next meal.
- Reservation applies only to counted hard/`one_of` bindings. Each bound occurrence reserves exactly **1 inventory unit**. If two selected Recipes bind the same counted Ingredient, that queued meal reserves 2 units of it.
- Presence-only Ingredients are never quantity-reserved. Planned optional Ingredients are also never reserved. The household accepts that optional inventory can become insufficient before final checkout.
- Reservation is virtual: queueing does not decrement aggregate inventory or FIFO batches. It only reduces the inventory and FIFO-batch view used to create the next meal snapshot. For FIFO items, the virtual reservation consumes the oldest batch first so freshness priority for the next meal begins at the first unreserved batch.
- Inventory displays real stock separately from queued reservation and next-meal availability. Manual counted decrements must not intentionally consume below the currently reserved amount; if external/shared state is already below the reservation, the system does not invent inventory to repair it.
- A visible queue warning is present throughout Meal Builder whenever at least one meal is queued, regardless of whether the active step is Inventory, Recipes, Cook, or Checkout. It reports queued-meal count and total counted main-ingredient units reserved, and the warning always includes a `结算` button. If the current meal has not reached Cook, this button opens a queue-only Checkout without changing the current meal or its active step; returning or completing that checkout restores the in-progress meal view.
- Queue order is preserved. When the current meal enters Checkout, all queued meals plus the current meal enter the same checkout session. When queue-only Checkout is opened earlier, only queued meals enter that session. Final totals are validated against current live inventory and committed once; either every meal in that checkout session is completed and removed from the queue, or nothing is deducted.

Opening `meal-builder/#checkout` waits for household state to load, including after sign-in if needed. Queued meals take priority and open queue-only Checkout locally without changing shared state. With an empty queue, the link scrolls to an already open Checkout or uses the normal Checkout action for a meal in Cook. If neither applies, the page stays on its current step and shows `现在没有待结算的饭`. The page also handles fragment changes while open. It removes the fragment after handling it so a refresh does not trigger it again.

## Recipe composition: Plan and Actual

Every Recipe composition has only three concepts:

```text
required/fixed Ingredients
one_of
optional groups
```

There is no separate supporting-protein UI, easy-braise UI, tomato UI, stage DSL, compatibility matrix, or per-Recipe optional member list.

### Plan in Recipes

- Every candidate Recipe card shows contribution chips, currently available required/`one_of` Ingredients, and time. Expand `构成` for non-empty 必需、选一、可加、做法、主食、器具 rows. Chips fill when they address an unmet meal requirement and show `已满` otherwise; they use the same unmet-requirement calculation as progress.
- Every candidate Recipe card also summarizes available Finish labels and serving choices. The default Finish resolves to the base `name_zh`; non-default Finish display names are local to that Recipe.
- The first `选择这道菜` tap opens an inline Plan draft only. It does not add the Recipe to `selectedRecipeIds`, change completion totals, affect selected-Ingredient reuse ranking, or persist shared meal state.
- Fixed hard requirements are shown but cannot be deselected. Draft section headings use Chinese; empty sections and a serving section containing only `不选` are omitted.
- Each `one_of` requirement is one section with exactly one active binding rendered as direct pressed/unpressed controls.
- Each referenced central optional group is one separate section; its members are multi-select. Section headings have a clear high-contrast hierarchy, and each selectable Ingredient is rendered as a bordered pressed/unpressed control rather than plain text.
- Overlapping central groups are deduped by referenced group order. Hard and `one_of` requirement Ingredients are hidden from optional sections.
- Finish is single-select and always has exactly one default when present. Finish additions are Cook View guidance only and do not affect Plan totals or inventory.
- Serving is single-select. `rice` or `noodles` adds one Staple in Plan when selected; no serving remains no Staple contribution from this feature. Only a currently available serving is offered, with an already-planned serving retained while editing.
- Plan optional choices are limited to the meal's frozen availability snapshot, except an already-selected choice remains visible while editing a selected Recipe so it can be deselected.
- A hard/`one_of` bound Ingredient is never shown again as an optional choice for the same Recipe.
- Plan `one_of` and optional controls update their draft pressed state synchronously on tap. Draft changes do not affect effective totals, candidate ranking, or shared persistence.
- `取消` discards the local draft. For a new candidate this leaves the Recipe unselected; for an existing selected Recipe it restores the persisted Plan without changes.
- `确认选择` atomically commits a new Recipe together with its current bindings and planned optionals. A selected Recipe exposes `编辑`; `确认修改` atomically replaces that Recipe's bindings and planned optionals without removing and re-adding the Recipe. Only after confirmation do derived totals, candidate re-ranking, and shared persistence reflect the Plan.
- Unselected optionals never count as already filling a meal slot.

The effective planned Recipe is:

```text
base Recipe
+ current one_of binding
+ selected optional contributions
+ Recipe-specific Child effect of selected optionals
+ selected serving: +1 Staple
```

Finish selection is intentionally absent from this calculation. It changes the resolved display name and Cook guidance only.

Child treatment is not a global optional-list property. An optional member counts toward Child Protein/Vegetable only when the Recipe has `child-all-ingredients-eaten`, the Ingredient has `child-eaten`, and that optional member actually contributes to the corresponding adult slot. Ingredient `child-eaten` alone does not override a Recipe's own base `child_coverage`.

### Actual at Checkout

Checkout represents what was actually cooked, not an edit to the earlier Plan.

- Actual starts from the planned `one_of` bindings and planned optionals.
- Actual starts from the planned serving when one was selected.
- The cook may switch `one_of` to another valid live-stock alternative.
- The cook may remove a planned optional.
- The cook may switch to another available serving or remove the serving. Serving consumption is one counted unit and is aggregated with the other Actual rows.
- The cook may add an unplanned optional from a group referenced by that Recipe if the Ingredient is currently in live inventory.
- The same Ingredient cannot be both a hard binding and an optional in one Recipe.
- Checkout edits never rewrite the Plan state used by Recipes/Cook View.
- Checkout does not reject a meal because the Actual composition no longer satisfies planning targets; the food has already been cooked.

Quantity controls remain Recipe-scoped so the cook can describe actual use per dish. Before commit, all Recipe quantities across every queued/current meal in that checkout session are aggregated by Ingredient. Counted defaults and +/- controls respect the remaining **global** inventory, so separate Recipe cards do not each independently default to consuming the full available quantity. Presence-only `用完` values aggregate with logical OR. The final transaction validates all totals first and then consumes once; there is never a per-Recipe or per-meal partial decrement.

## Targets, completion, and ranking

- Protein, Vegetable, and Staple are family planning slots, not nutrition servings or grams. A Recipe may contribute multiple slots; for example, a meat-and-vegetable dish may contribute `protein: 0.5` and `vegetable: 1`.
- Protein uses an internal `+0.5` tolerance. Once the target is met, candidates that exceed remaining tolerance without filling another unmet slot or Child coverage disappear. A half-protein dish that also fills Vegetable ranks above a pure half-protein fallback when Child Protein is still missing; a larger child-suitable protein may remain as a hard-coverage fallback.
- Child mode defaults **on**. With it enabled, both Child Protein and Child Vegetable coverage are hard meal-completion requirements. This is dynamic state aggregation, not a simple Recipe-category filter.
- Base `child_coverage` answers whether the same Recipe can provide a realistically chewable child portion through normal serving adjustments such as cutting shorter/smaller, a brief extra softening step, or adult deboning/checking. Current preference or willingness to eat is not a hard coverage condition. A quick stir-fry whose defining result remains chewy does not count merely because it can be cut smaller; meat braised/stewed genuinely soft can count, including ribs only after adult deboning and bone-fragment checks.
- Base `child_coverage` may be `true`, `false`, or `ingredient-dependent`. An ingredient-dependent Recipe reads the selected Ingredient's declared child coverage; `unknown` never satisfies a hard Child requirement. General `child_suitable`, `child_texture`, and `child_serving` notes remain separate facts.
- A candidate may remain visible when an available optional could fill a currently unmet adult or Child gap. That **potential** keeps the Recipe discoverable but does not count the gap as filled until the user actually selects the optional.
- Candidate ranking first separates dishes by bound-Ingredient reuse. A candidate whose current hard/`one_of` binding shares any Ingredient already bound by a selected Recipe stays visible but is placed after candidates using different bound Ingredients. Selected optional add-ons do not trigger this reuse demotion. This keeps repeated tofu/meat/etc. choices available without letting one stocked Ingredient dominate the top of the remaining list.
- Recipes tagged `meal-extra` are feasible whenever their hard Ingredient is in the current meal's available snapshot. They remain visible regardless of adult or Child target completion, never change completion totals, and appear after ordinary meal candidates in stable Recipe order.
- **Within each reuse group, freshness priority is ordered by Ingredient role before age.** A qualifying FIFO Ingredient used by a fixed hard requirement ranks above one used by the current `one_of` binding, which ranks above one merely available through a referenced optional group. Role outranks age, so an older optional never jumps ahead of a younger qualifying hard or `one_of` Ingredient. Within the same role, the oldest qualifying Ingredient ranks first. Fixed hard and `one_of` scopes use the current binding; optional scope includes available referenced group members even before selection. A FIFO Ingredient qualifies only when its frozen oldest-stock age is strictly greater than its own `freshness_priority_days`; an unavailable optional does not count. Only after freshness role and age does the normal correctness/repetition/fit/time ordering apply within that reuse group.
- In Recipes, every qualifying Ingredient across the current hard/`one_of` binding plus available referenced optional members is still shown in the existing freshness-signal position as a compact red outlined badge with the hourglass icon, Ingredient name, and age in days from the current meal's frozen oldest-stock date (for example, `番茄 8天`). Available optional members render even before the user selects them; multiple qualifying Ingredients render as separate badges. The visible badge does not use the word `临期`. Cook View and Checkout do not display freshness badges.
- For an unselected Recipe with a `one_of` requirement, the default binding prefers the oldest available FIFO option, but never if that choice would solve fewer currently unmet Child-coverage requirements than the normal deterministic option. An existing selected/manual binding is never silently rebound because another Ingredient becomes older.
- Once Vegetable is filled, a feasible `vegetable-centered` Recipe with zero base Protein still remains a candidate when its **currently bound vegetable** is past that Ingredient's FIFO freshness threshold. This bypass does not apply to merely available alternatives or optional add-ons, and does not reintroduce Protein-only dishes after Protein is filled. Current-meal availability/exclusions and explicit `one_of` bindings still apply.
- Recipe availability is evaluated from each hard `ingredients[]` identity and any matching `one_of` option. Pantry items are display-only Cook View text and never participate in availability or inventory. A Starter Ingredient is available for this meal; it is not mandatory to consume.
- Recipes exposes global and per-section bulk availability controls for stocked visible Starter Ingredients. Bulk select/deselect changes only the current meal filter, never shared inventory. Ingredient availability filters affect future Recipe discovery only: once a Recipe is selected, later filter changes do not hide, remove, rebind, or otherwise change that selected Recipe; it continues to contribute to completion, Cook View, and checkout until explicitly removed or reset.
- The UI sections are data-driven by `starter.section`; every visible section can collapse, and collapsing never clears selections. The Recipes ingredient filter adds one parent fold above those sections, and Inventory category jumps use the same rendered section identities rather than a separate hard-coded category list. `starter.order` is stable and not alphabetic.

## FIFO inventory scope and migration

FIFO is explicit Ingredient data, not a category inference. The current tracked scope is fresh pork, chicken, beef, lamb/goat; non-frozen leafy and other vegetables; and soft tofu, firm tofu, egg tofu, and pressed tofu. Each FIFO Ingredient also declares its own positive-integer `freshness_priority_days`; current values are 3 for fresh meat, 5 for non-frozen vegetables, and 7 for the four fresh tofu Ingredients. Fish/shellfish, mushrooms, eggs, dry tofu products, frozen/processed meats, frozen vegetables, staples, and pantry items are not freshness-tracked unless their canonical Ingredient record is deliberately changed later.

When this feature first reads aggregate stock for a FIFO Ingredient without batch metadata, that pre-existing quantity is assigned the one-time migration date `2026-08-18`. This preserves FIFO ordering without inventing a more precise historical purchase date. Normal manual additions use the local calendar date of the inventory write. A reviewed Chat-assisted bulk import instead uses its validated, editable `stocked_on` date and adds the imported quantity to that dated batch; same-date imports merge without rewriting older batches.

## Optional groups and standalone coverage

Vegetable Recipes represent a real cooking structure, not every seasoning label. Compatible hard alternatives use `one_of` rather than duplicate stable IDs. Optional variants use central groups rather than duplicate Recipes when the base dish identity remains the same.

`addon-only` is a data-quality exemption from standalone Recipe coverage for an Ingredient intentionally used only as an optional/supporting item. It does not by itself make that Ingredient available to every Recipe. Runtime optional eligibility requires both central group membership and a Recipe reference to that group.

The retired `easy-braise-addon` Ingredient tag, `iron-pan-braise` Recipe tag, and per-Recipe optional-supporting-protein allow-list are not active behavior and must not return.

## Reset, errors, and privacy

Resetting Recipe selection keeps the shared inventory unchanged. Clearing shared inventory requires explicit confirmation and removes any FIFO batch metadata with the aggregate inventory; it does not cancel queued meals or their reservation records. Firebase/auth errors are shown; there is no local-data fallback. The Chat-assisted importer persists only the resulting normal inventory and FIFO batch state, not pasted JSON, images, Chat transcripts, or import history. The page never stores names, birthdays, addresses, schedules, diagnoses, Gmail addresses, UIDs, tokens, or private notes.
# Inventory lifecycle

Step 1 is one Inventory page with local display views. It defaults to `冷藏`; `冷冻` includes active thaw jobs, `冷藏+冷冻` combines all live storage states, and `全部` additionally reveals zero-stock visible Ingredients. The selected display view is UI-only and is not shared household state. Refrigerated FIFO batches are dated; frozen counted stock is one aggregate with no date or age. Thaw is an independent 36-hour job and completes into refrigerated stock; cancellation returns its quantity to the frozen aggregate. Refrigerated batch discard can be restored by any connected device for five minutes. These writes never rewrite the current-meal snapshot.
