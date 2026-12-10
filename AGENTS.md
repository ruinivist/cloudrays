# Code layout

- Open implementation, test, and setup files with a review guide: purpose, an ASCII diagram, and the main decisions or failure paths.
- Keep longer explanations in that file header. Explain formats that cannot contain comments in the README.
- Group related lines into logical blocks and leave a blank line between blocks.
- In longer functions, separate setup, checks, main work, and results.
- Label major blocks with short comments so the flow is easy to scan.
- Add a one-line JSDoc comment to every named function and method, including private helpers.
- Keep function and block comments short. Skip comments that repeat the code.
