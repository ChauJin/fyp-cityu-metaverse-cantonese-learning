# Market3D Vocabulary Guide

## Where the vocabulary lives

Edit the stall vocabulary in:

- `frontend/Market3D/market3d-scene.js`

The vocabulary is stored inside the `createStalls(t)` function.
Each stall object contains a `words` array.

## Required fields for each vocabulary item

Each item inside a stall's `words` array must include:

```js
{
  text: "加飯",
  jyutping: "gaa1 faan6",
  meaning: "Add rice"
}
```

Required fields:

- `text`: Chinese word or phrase shown to the learner
- `jyutping`: Jyutping in the current project format, for example `gaa1 faan6`
- `meaning`: short English meaning

No other per-word fields are required right now.

## How to add a new word to an existing stall

1. Open `frontend/Market3D/market3d-scene.js`
2. Find the correct stall, for example `bbq`
3. Add a new object inside that stall's `words` array

Example:

```js
words: [
  { text: "叉燒", jyutping: "caa1 siu1", meaning: "Char siu" },
  { text: "加飯", jyutping: "gaa1 faan6", meaning: "Add rice" }
]
```

## How to add a new stall in the future

Add a new object inside the `return` object in `createStalls(t)`.
Follow the same structure as the existing stalls.

You will need:

- `name_key`
- `icon`
- `desc_key`
- `greeting_hint_key`
- `color`
- `greeting`
- `position`
- `stallRotation`
- `ownerOffset`
- `ownerRotation`
- `get name()`
- `get desc()`
- `words`

You should also add the related i18n text in `market3d-i18n.js`.

## Important stability note

Keep `text` and `jyutping` stable after release if possible.

The Market3D completion key uses:

- `stallKey`
- `text`
- `jyutping`

So if you change a word's `text` or `jyutping` later, previously saved `completed_items` progress may no longer match that word.

## What to test after adding vocabulary

After saving, refresh Market3D and test:

1. Open each stall's practice modal
2. Confirm the new word appears correctly
3. Confirm the `Next` button cycles through the expanded list
4. Record and evaluate one of the new words
5. Confirm XP still awards normally for first-time completion
6. Confirm repeated completion does not award extra XP
7. Confirm the Words Learned modal still groups and shows the completed word correctly
