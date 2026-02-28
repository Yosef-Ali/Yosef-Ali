import { GoogleGenAI } from '@google/genai';

export async function extractTextFromImage(base64Image: string, previousLayoutContext: string = '', retries = 3): Promise<string> {
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  
  // Remove the data URL prefix if present
  const base64Data = base64Image.replace(/^data:image\/(png|jpeg|jpg);base64,/, '');
  
  const imagePart = {
    inlineData: {
      mimeType: 'image/jpeg',
      data: base64Data,
    },
  };

  let promptText = `You are an advanced OCR and document analysis system (Nano Banana & Layout Agent).
Please perform high-accuracy text extraction on this document image (which contains Amharic text).

CRITICAL INSTRUCTIONS FOR LAYOUT & THEME (STRICT ENFORCEMENT):
The user has selected a specific "Theme" for this document based on a perfect previous extraction. You MUST format the output using the following HTML/CSS patterns:

1. TWO-COLUMN GRID: If the page has two columns, wrap the content in:
   <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 4rem; width: 100%;">
     <div><!-- Column 1 content --></div>
     <div><!-- Column 2 content --></div>
   </div>
   If it's a single column, use a simple <div style="width: 100%;">.

2. TYPOGRAPHY & COLORS (CRITICAL):
   - Main Headers (Black): <h2 style="text-align: center; font-weight: 900; color: #000000; font-size: 1.25rem; margin-bottom: 2rem;">...</h2>
   - Subheaders (Dark Red): <h3 style="text-align: center; font-weight: bold; color: #b91c1c; font-size: 1.1rem; margin-bottom: 1rem; letter-spacing: 0.1em;">...</h3>
   - Body Text (Black, Justified): <p style="line-height: 1.8; color: #1c1917; margin-bottom: 2rem; text-align: justify; font-size: 1rem;">...</p>

3. ABSOLUTELY NO BORDERS: Remove all decorative outer borders, page borders, and bounding boxes from the original document. Keep it modern, clean, and completely borderless.
4. NO OUTER SPACING: Do NOT add padding or margins to the outermost HTML container, as the parent element already handles the A4 page margins.
5. IMAGE REPLICATOR: If the document contains photos, logos, or graphics, insert this exact HTML placeholder at the location:
<div class="ai-image-placeholder" data-description="[brief description of image]" style="width: 100%; min-height: 150px; background: #f1f5f9; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; border: 2px dashed #cbd5e1; margin: 1rem 0; border-radius: 0.5rem; padding: 1rem;">
  <span style="color: #64748b; margin-bottom: 0.75rem; font-weight: 500;">[Image: brief description]</span>
  <button class="generate-image-btn print:hidden" style="padding: 0.5rem 1rem; background: #4f46e5; color: white; border: none; border-radius: 0.375rem; cursor: pointer; font-size: 0.875rem; font-weight: 500; box-shadow: 0 1px 2px rgba(0,0,0,0.05);">Generate Image</button>
</div>
6. Do NOT wrap the output in markdown blocks like \`\`\`html. Output ONLY the raw HTML code starting with a container <div>.
7. Do NOT include <html>, <head>, or <body> tags. Just the content.
8. DO NOT SIMPLIFY: You must extract the text exactly as it appears on THIS specific page, but apply the theme styles above.`;

  if (previousLayoutContext) {
    promptText += `\n\nLAYOUT AGENT CONTEXT (Previous Page):\nTo maintain consistency across similar pages, please analyze the structural patterns from the previous page's HTML below and reuse the same inline styles, margins, and structural conventions where applicable. HOWEVER, you MUST extract the actual text and content from the CURRENT image, do not hallucinate text from the previous page:\n\n${previousLayoutContext.substring(0, 1500)}...`;
  }

  const textPart = {
    text: promptText,
  };

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-3.1-pro-preview',
        contents: { parts: [imagePart, textPart] },
      });
      return response.text || '';
    } catch (error: any) {
      console.error(`API attempt ${attempt} failed:`, error);
      if (attempt === retries) {
        throw error;
      }
      // If it's a rate limit or quota error, wait much longer (exponential backoff)
      const isRateLimit = error?.status === 429 || error?.message?.includes('429') || error?.message?.includes('quota') || error?.message?.includes('RESOURCE_EXHAUSTED');
      const delay = isRateLimit ? 10000 * attempt : 2000;
      console.log(`Waiting ${delay}ms before retry...`);
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  
  return '';
}

export async function generateImageForPlaceholder(description: string): Promise<string | null> {
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  
  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3.1-flash-image-preview',
      contents: {
        parts: [
          { text: `Generate a high-quality, clean cartoon drawing or line art illustration based on this description: ${description}. The style should be a professional cartoon drawing, suitable for an educational or story book.` },
        ],
      },
      config: {
        imageConfig: {
          aspectRatio: "1:1",
          imageSize: "1K"
        }
      }
    });
    
    for (const part of response.candidates?.[0]?.content?.parts || []) {
      if (part.inlineData) {
        return `data:${part.inlineData.mimeType};base64,${part.inlineData.data}`;
      }
    }
  } catch (error) {
    console.error("Failed to generate image:", error);
  }
  return null;
}
