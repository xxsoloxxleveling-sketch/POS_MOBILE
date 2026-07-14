
import re

def fix(path):
    with open(path, "r", encoding="utf-8") as f:
        c = f.read()

    c = c.replace("|| AppError::internal()", "AppError::internal")
    c = c.replace("|| AppError::validation()", "AppError::validation")
    c = c.replace("|| AppError::not_found()", "AppError::not_found")
    
    # fix the test import
    if "tests" in path:
        c = c.replace("use sqlx::Row;\n", "")
        
    with open(path, "w", encoding="utf-8") as f:
        f.write(c)

fix("c:/POS/src-tauri/src/db/customer_credit.rs")
fix("c:/POS/src-tauri/src/db/customer_credit_tests.rs")

