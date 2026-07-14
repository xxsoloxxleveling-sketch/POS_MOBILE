
import re

with open("c:/POS/src-tauri/src/db/customer_credit.rs", "r", encoding="utf-8") as f:
    c = f.read()

c = re.sub(r"AppError::validation\([^)]+\)", "AppError::validation()", c)
c = re.sub(r"AppError::internal_message\([^)]+\)", "AppError::internal()", c)
c = re.sub(r"AppError::not_found\([^)]+\)", "AppError::not_found()", c)
c = c.replace("AppError::validation(\"conflict on idempotent request parameters\")", "AppError::conflict()")

with open("c:/POS/src-tauri/src/db/customer_credit.rs", "w", encoding="utf-8") as f:
    f.write(c)

