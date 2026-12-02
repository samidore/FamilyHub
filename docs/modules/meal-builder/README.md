# Meal Builder

Meal Builder is a dynamic household meal-planning tool. Available ingredients plus meal targets produce live recipe candidates, selected dishes, a Cook View, and a transaction-safe inventory checkout. It is a planning aid, not a nutrition calculator.

## Documentation

- [`behavior.md`](behavior.md): four-step flow, ranking, child coverage, Cook View, checkout, and household rules.
- [`data-model.md`](data-model.md): YAML layout, schemas, stable IDs, indexes, controlled values, and Recipe/Ingredient data-change transactions.
- [`inventory-import.md`](inventory-import.md): Chat/image-assisted inventory JSON contract, quantity inference, review, and import semantics.
- [`grocery-recording.md`](grocery-recording.md): triggered grocery-recording workflow, live Ingredient matching, receipt reconciliation, and final JSON handoff.
- [`firebase.md`](firebase.md): Google sign-in, Realtime Database membership, shared state, repository variables, and rules verification.

Read only what the change needs: `behavior.md` for UI or meal logic, `data-model.md` for YAML/records/indexes/loaders, `inventory-import.md` for Chat-assisted bulk inventory entry, `grocery-recording.md` only when entering grocery recording mode, and `firebase.md` for shared state.

## Data source

Active Meal Builder data is the indexed YAML tree under `src/data/meal-builder/`. Indexes define active membership and order; filesystem traversal does not.

## Ingredient coverage report

From the repository root, run:

```bash
node scripts/report-meal-coverage.mjs
```

The JSON report includes the data version, active counts, and per-visible-Ingredient Recipe IDs and names. It separately reports missing references, optional-only use, missing required standalone fallbacks, Ingredients with just one required Recipe or one standalone Recipe, and intentional `addon-only` Ingredients. Findings can overlap. A required Recipe is counted once per Ingredient, including each eligible `one_of` member; a standalone Recipe has exactly one requirement. Optional groups count only where a Recipe actually exposes the member. Archived records, recommended pairings, and inventory-neutral Finish choices do not count as independent Recipe coverage. This is a read-only diagnostic, not a replacement for the normal validation gate, and can report all coverage gaps even when that gate would fail. It does not inspect Firebase inventory.
