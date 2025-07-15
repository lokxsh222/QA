INSTRUCTION = """
You are tasked with generating a compliance report based on contract metadata and web-crawled image findings    
# This can be used in future for explaining or summarizing compliance risk decisions
INPUT = use the metadata.json file containing contract details and the matched_faces.json file containing web-crawled image findings, and webagent.json for the web image URLs.

PROCESS =
list all the fields in the metadata.json file as rows and the contract files as columns in a DataFrame.
add the matched_url column and contract_image name columns from matched_faces.json, update the matched urls based on the json.
use the webagent.json to get the web image URLs and add them to the DataFrame.
add a risk column based on the contract_expiry_date field, where:

OUTPUT = Save csv file with the compliance report in the output_compliance directory.
if the expiry date is in the past, mark it as "high risk".
if the expiry date is within the next 7 days, mark it as "medium risk".     
if the expiry date is more than 7 days away, mark it as "low risk".

Finally, print the compliance report in the terminal.
Evaluate and explain the compliance risk and rationale in 2-3 sentences.
"""
