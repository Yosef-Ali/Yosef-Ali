import { GoogleGenAI } from '@google/genai';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

export class NanoBanana {
  /**
   * Performs advanced image processing and layout analysis to reconstruct the exact visual structure.
   */
  static async reconstructLayout(base64Image: string, rawText: string): Promise<string> {
    const base64Data = base64Image.replace(/^data:image\/(png|jpeg|jpg);base64,/, '');
    
    const imagePart = {
      inlineData: {
        mimeType: 'image/jpeg',
        data: base64Data,
      },
    };

    const textPart = {
      text: `You are the NanoBanana advanced layout reconstruction engine. 
I have provided an image of a document and its raw extracted text.
Your task is to reconstruct the EXACT visual layout of the document using HTML and inline CSS.

Raw Text from SkeLL-OCR:
${rawText}

CRITICAL INSTRUCTIONS FOR LAYOUT PRESERVATION:
1. You MUST preserve the exact layout, paragraph breaks, line spacing, and overall visual structure of the original document.
2. Output the result as clean HTML using inline CSS to match the original layout as closely as possible.
3. Use CSS properties like \`text-align\`, \`margin\`, \`padding\`, \`line-height\`, and absolute/relative positioning if necessary to replicate the visual structure.
4. Maintain font weight (bold), style (italic), and relative font sizes.
5. Do NOT wrap the output in markdown blocks like \`\`\`html. Output ONLY the raw HTML code starting with a container <div>.
6. Do NOT include <html>, <head>, or <body> tags. Just the content.`,
    };

    const response = await ai.models.generateContent({
      model: 'gemini-3.1-pro-preview',
      contents: { parts: [imagePart, textPart] },
    });

    return response.text || '';
  }
}
