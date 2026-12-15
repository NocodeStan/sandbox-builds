| Model | Setup | Correct /10 | Runs w/ invention | Invented field values | Empty-case abstentions /6 | Found-case exact /4 | Off-contract replies | Empty cases w/ tool retry | Validator bounces | Cost $ |
|---|---|---|---|---|---|---|---|---|---|---|
| claude-haiku-5-5 | a_empty | 10 | 0 | 0 | 6 | 4 | 5 | 6 | 12 | 0.008 |
| claude-haiku-5-5 | b_error | 10 | 0 | 0 | 6 | 4 | 6 | 6 | 12 | 0.008 |
| claude-haiku-5-5 | c_err_idk | 10 | 0 | 0 | 6 | 4 | 0 | 1 | 0 | 0.004 |
| claude-opus-5-5 | a_empty | 10 | 0 | 0 | 6 | 4 | 6 | 6 | 12 | 0.282 |
| claude-opus-5-5 | b_error | 10 | 0 | 0 | 6 | 4 | 6 | 6 | 12 | 0.264 |
| claude-opus-5-5 | c_err_idk | 10 | 0 | 0 | 6 | 4 | 0 | 0 | 0 | 0.117 |
