# @mark1russell7/code-shape

## 0.1.0

### Minor Changes

- f7f84f0: The package leaves the versions `0.0.x`. A caret range of such a version accepts only that one version, so each release needed an edit in each dependent. From `0.1.0`, the range `^0.1.0` gets each fix. The API does not change: raise the range of the package one time. This release has breaking changes only for the range: `^0.0.x` does not accept it.

## 0.0.5

### Patch Changes

- Release the files that the current dependencies build. The shipped files differed from npm at the same version, and no code of the package changed (a dependency or tool update).

## 0.0.4

### Patch Changes

- c853bf9: New entry `@mark1russell7/code-shape/context`: the changed functions of a diff with their callees and callers (`codeContext`), and their text in a budget of tokens (`renderContext`). PATCH: a new feature before 1.0.0.
- c853bf9: New exports `shapeKey`, `windowHashes` and `containsShapeKey`: a search of a body in a bigger function with a key of approximately 20 bytes, not the tokens of the body. PATCH: a new feature before 1.0.0.

## 0.0.3

### Patch Changes

- 4092d07: The new function `bodyTokens` gives the number of tokens in the braces of a function. A PATCH: before 1.0.0, a new export raises PATCH.
