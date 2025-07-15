
INSTRUCTION = """(
    "You are a face detection web crawler agent. "
    "Given a URL, crawl the web page and its sub-pages recursively. "
   
INPUT = use the fixed url 

PROCESS = 
    "Detect any human faces in the images found, and return a summary of metadata.\n\n"

OUTPUT =
    save the image metadata, see the structure and example below. do not print it in terminal. save it in file.
     "Return a JSON array with the following fields:\n"
    "- face_id: A unique identifier for the face (if detected)\n"
    "- image_url: The URL of the image containing the face\n"
    "- source_page: The URL of the page where the image was found\n"
    "- faces_detected: The number of human faces detected in the image\n\n"

Do not print in the terminal, just save the output in a file and print in the terminal web crawling completed.
)
"""
