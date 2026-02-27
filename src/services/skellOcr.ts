import { GoogleGenAI } from '@google/genai';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

export class SkellOCR {
  /**
   * Extracts raw text and structural metadata from an image.
   * Optimized for Amharic character recognition.
   */
  static async extractText(base64Image: string): Promise<string> {
    const base64Data = base64Image.replace(/^data:image\/(png|jpeg|jpg);base64,/, '');
    
    const imagePart = {
      inlineData: {
        mimeType: 'image/jpeg',
        data: base64Data,
      },
    };

    const textPart = {
      text: `You are the SkeLL-OCR engine. Extract the raw text from this image, focusing on high-accuracy character recognition for Amharic and English. Return the text with basic paragraph breaks. Do not include any HTML or markdown formatting.`,
    };

    const response = await ai.models.generateContent({
      model: 'gemini-3.1-pro-preview',
      contents: { parts: [imagePart, textPart] },
    });

    return response.text || '';
  }
}
