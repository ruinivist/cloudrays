## ADDED Requirements

### Requirement: Consistent card rendering
Offline preview, local review and hosted review SHALL interpret the same card Markdown consistently, preserving literal prices and code and distinguishing inline from display math.

#### Scenario: Prices beside a formula
- **WHEN** a card contains `Price $5 or $10 with $x$.`
- **THEN** each view shows both prices literally and renders only `x` as inline math

#### Scenario: Dollar signs in code
- **WHEN** a card contains the price `$5` followed by an inline code span containing `echo $HOME` and a fenced code block containing `$x$`
- **THEN** each view preserves the price and both code samples literally

#### Scenario: Display equations
- **WHEN** a card contains `$$x^2$$` on its own line and a separate multiline equation delimited by `$$` with a line starting with `+ b`
- **THEN** each view renders two display equations and keeps the plus sign inside the second equation
