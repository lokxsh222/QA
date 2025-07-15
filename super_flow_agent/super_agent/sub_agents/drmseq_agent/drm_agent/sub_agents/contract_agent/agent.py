from google.adk import Agent
from .prompt import INSTRUCTION
from pathlib import Path
from .tools.processor import extract_pdf_texts, extract_pdf_images, save_texts_to_json
from .tools.paths import METADATA_JSON, GEMINI_MODEL

root_agent=Agent(
    name="contract_agent",
    model="gemini-2.5-flash-preview-05-20",
    description="Contract_Agent that will read content from pdf make it as a json and save the json" , 
    instruction=("You are a contract agent that will read content from pdf, parse the text, and save the parsed text in json. "
    "You will start the function with any message. "
    "You will read the pdf from sample_contracts using the tool extract_pdf_texts to read the content of the pdf. "
    "Then you will extract the embedded images from the pdf files. Now, use the tool extract_pdf_images to extract embedded images and save the extracted embedded images in IMAGE_OUTPUT_DIR. "
    "Now you will extract the text of the pdf files and parse the text of the pdf files and using the tool save_texts_to_json save the parsed text of the pdf files in a json file METADATA_JSON"
    "Do this automatically, even if the user provides no input."
),
    tools=[
        extract_pdf_texts,
        extract_pdf_images,
        save_texts_to_json
    ],
)

contract_agent = root_agent



