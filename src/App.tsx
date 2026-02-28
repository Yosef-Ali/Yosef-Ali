import React, { useState, useRef, useEffect } from 'react';
import { Upload, FileText, Download, Loader2, Image as ImageIcon, StopCircle, Key, Printer, Wand2, Library, Save, Trash2, X, FolderOpen } from 'lucide-react';
import { convertPdfToImages } from './utils/pdf';
import { extractTextFromImage, generateImageForPlaceholder } from './services/geminiService';
import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas';
import { saveDocument, getDocumentSummaries, loadDocument, deleteDocument, DocumentSummary } from './utils/storage';

declare global {
  interface Window {
    aistudio?: {
      hasSelectedApiKey: () => Promise<boolean>;
      openSelectKey: () => Promise<void>;
    };
  }
}

export default function App() {
  const [file, setFile] = useState<File | null>(null);
  const [images, setImages] = useState<string[]>([]);
  const [pageResults, setPageResults] = useState<Record<number, string>>({});
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState('');
  const [autoSaveTriggered, setAutoSaveTriggered] = useState(false);
  const [isAiStudioAvailable, setIsAiStudioAvailable] = useState(false);
  const [hasApiKey, setHasApiKey] = useState(true); // Default true for local dev without aistudio
  const [isDownloading, setIsDownloading] = useState(false);
  
  // Library State
  const [isLibraryOpen, setIsLibraryOpen] = useState(false);
  const [savedDocs, setSavedDocs] = useState<DocumentSummary[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  
  // Page range selection
  const [startPage, setStartPage] = useState<number>(1);
  const [endPage, setEndPage] = useState<number>(1);
  
  const printRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef(false);

  useEffect(() => {
    // Check if AI Studio API key selection is available
    if (typeof window !== 'undefined' && window.aistudio) {
      setIsAiStudioAvailable(true);
      window.aistudio.hasSelectedApiKey().then(hasKey => {
        setHasApiKey(hasKey);
      }).catch(err => {
        console.error("Failed to check API key status:", err);
      });
    }
    loadLibrary();
  }, []);

  const loadLibrary = async () => {
    try {
      const docs = await getDocumentSummaries();
      setSavedDocs(docs);
    } catch (err) {
      console.error("Failed to load library:", err);
    }
  };

  useEffect(() => {
    // Auto-save (print dialog) when processing finishes and pages exist
    if (autoSaveTriggered && !processing && Object.keys(pageResults).length > 0) {
      const timer = setTimeout(() => {
        window.print();
        setAutoSaveTriggered(false);
      }, 1000); // Give the DOM time to render the final pages
      return () => clearTimeout(timer);
    }
  }, [autoSaveTriggered, processing, pageResults]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (!selectedFile) return;

    setFile(selectedFile);
    setImages([]);
    setPageResults({});
    setAutoSaveTriggered(false);
    setProgress('Loading file...');

    try {
      if (selectedFile.type === 'application/pdf') {
        const extractedImages = await convertPdfToImages(selectedFile);
        setImages(extractedImages);
        setStartPage(1);
        setEndPage(extractedImages.length);
      } else if (selectedFile.type.startsWith('image/')) {
        const reader = new FileReader();
        reader.onload = (event) => {
          if (event.target?.result) {
            const img = new Image();
            img.onload = () => {
              const canvas = document.createElement('canvas');
              let width = img.width;
              let height = img.height;
              
              // Max dimensions to prevent payload size errors
              const MAX_WIDTH = 1600;
              const MAX_HEIGHT = 1600;
              
              if (width > height) {
                if (width > MAX_WIDTH) {
                  height *= MAX_WIDTH / width;
                  width = MAX_WIDTH;
                }
              } else {
                if (height > MAX_HEIGHT) {
                  width *= MAX_HEIGHT / height;
                  height = MAX_HEIGHT;
                }
              }
              
              canvas.width = width;
              canvas.height = height;
              const ctx = canvas.getContext('2d');
              ctx?.drawImage(img, 0, 0, width, height);
              
              setImages([canvas.toDataURL('image/jpeg', 0.8)]);
              setStartPage(1);
              setEndPage(1);
            };
            img.src = event.target.result as string;
          }
        };
        reader.readAsDataURL(selectedFile);
      } else {
        alert('Please upload a PDF or an image file.');
      }
    } catch (error) {
      console.error('Error loading file:', error);
      alert('Failed to load file.');
    } finally {
      setProgress('');
    }
  };

  const stopProcessing = () => {
    abortRef.current = true;
    setProcessing(false);
    setProgress('Processing stopped by user.');
  };

  const handleProcess = async (forceRegenerate = false) => {
    if (images.length === 0) return;
    
    // Validate page range
    const startIdx = Math.max(0, startPage - 1);
    const endIdx = Math.min(images.length - 1, endPage - 1);
    
    if (startIdx > endIdx) {
      alert('Invalid page range.');
      return;
    }

    setProcessing(true);
    setAutoSaveTriggered(false);
    abortRef.current = false;
    
    try {
      let previousLayoutContext = '';
      if (startIdx > 0 && pageResults[startIdx - 1]) {
        previousLayoutContext = pageResults[startIdx - 1];
      }
      
      const totalToProcess = endIdx - startIdx + 1;
      let processedCount = 0;
      
      for (let i = startIdx; i <= endIdx; i++) {
        if (abortRef.current) break;
        processedCount++;
        
        if (!forceRegenerate && pageResults[i]) {
          setProgress(`Page ${i + 1} loaded from cache...`);
          previousLayoutContext = pageResults[i];
          continue;
        }

        setProgress(`Processing page ${i + 1} (File page ${processedCount} of ${totalToProcess})...`);
        
        try {
          let html = await extractTextFromImage(images[i], previousLayoutContext);
          // Clean up markdown code blocks if the model accidentally included them
          html = html.replace(/^```html\n?/, '').replace(/\n?```$/, '');
          setPageResults(prev => ({ ...prev, [i]: html }));
          // Pass the generated HTML layout to the next page for consistency
          previousLayoutContext = html;
        } catch (pageError: any) {
          console.error(`Error on page ${i + 1}:`, pageError);
          const isQuota = pageError?.status === 429 || pageError?.message?.includes('429') || pageError?.message?.includes('quota') || pageError?.message?.includes('RESOURCE_EXHAUSTED');
          
          if (isQuota) {
            setPageResults(prev => ({ ...prev, [i]: `<div style="padding: 2rem; text-align: center; color: #b91c1c; background: #fef2f2; border: 2px solid #f87171; border-radius: 0.5rem; margin: 2rem;"><strong>API Quota Exceeded (Error 429)</strong><br/><br/>You have hit the Gemini API rate limit or your daily quota.<br/>If you have a paid Google Cloud project, please click the <b>"Connect Pro Key"</b> button at the top of the page to link your own API key and bypass the free tier limits.<br/><br/>Processing has been paused.</div>` }));
            break; // Stop processing further pages immediately
          } else {
            // Insert an error page placeholder instead of aborting the whole document
            setPageResults(prev => ({ ...prev, [i]: `<div style="padding: 2rem; text-align: center; color: red;">Failed to process page ${i + 1}. Please try again later.</div>` }));
          }
        }

        // Add a 5-second delay between pages to avoid hitting the 15 RPM free tier limit
        if (i < endIdx && !abortRef.current) {
          setProgress(`Waiting to prevent rate limits... (Page ${i + 1} done)`);
          await new Promise(resolve => setTimeout(resolve, 5000));
        }
      }
      if (!abortRef.current) {
        setAutoSaveTriggered(true);
      }
    } catch (error) {
      console.error('Error processing images:', error);
      alert('Failed to process images.');
    } finally {
      setProcessing(false);
      if (!abortRef.current) setProgress('');
    }
  };

  const handlePageClick = async (e: React.MouseEvent<HTMLDivElement>, pageIndex: number) => {
    if (processing) return;
    
    const target = e.target as HTMLElement;
    const btn = target.classList.contains('generate-image-btn') ? target : target.closest('.generate-image-btn') as HTMLElement;
    
    if (btn) {
      const placeholder = btn.closest('.ai-image-placeholder') as HTMLElement;
      if (!placeholder) return;
      
      const description = placeholder.getAttribute('data-description') || 'document graphic';
      
      // Find index of this placeholder in the current page
      const allPlaceholdersInPage = Array.from(e.currentTarget.querySelectorAll('.ai-image-placeholder'));
      const placeholderIndex = allPlaceholdersInPage.indexOf(placeholder);
      if (placeholderIndex === -1) return;

      // Set loading state
      setPageResults(prev => {
        const newPages = { ...prev };
        const parser = new DOMParser();
        const doc = parser.parseFromString(newPages[pageIndex], 'text/html');
        const phs = doc.querySelectorAll('.ai-image-placeholder');
        if (phs[placeholderIndex]) {
          phs[placeholderIndex].innerHTML = `<div style="color: #4f46e5; font-weight: 500; display: flex; align-items: center; justify-content: center; gap: 8px;"><svg class="animate-spin h-5 w-5" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg> Generating...</div>`;
          newPages[pageIndex] = doc.body.innerHTML;
        }
        return newPages;
      });

      const imgBase64 = await generateImageForPlaceholder(description);
      
      setPageResults(prev => {
        const newPages = { ...prev };
        const parser = new DOMParser();
        const doc = parser.parseFromString(newPages[pageIndex], 'text/html');
        const phs = doc.querySelectorAll('.ai-image-placeholder');
        if (phs[placeholderIndex]) {
          if (imgBase64) {
            const img = doc.createElement('img');
            img.src = imgBase64;
            img.style.width = '100%';
            img.style.borderRadius = '0.5rem';
            img.style.objectFit = 'cover';
            phs[placeholderIndex].parentNode?.replaceChild(img, phs[placeholderIndex]);
          } else {
            phs[placeholderIndex].innerHTML = `<span style="color: #ef4444; font-weight: 500;">Failed to generate image.</span>`;
          }
          newPages[pageIndex] = doc.body.innerHTML;
        }
        return newPages;
      });
    }
  };

  const handleLibraryDownloadPdf = async (id: string) => {
    try {
      setIsLibraryOpen(false);
      setIsDownloading(true);
      setProgress('Loading document for PDF export...');
      const doc = await loadDocument(id);
      if (!doc) throw new Error("Document not found");

      const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
      
      const container = document.createElement('div');
      container.style.position = 'absolute';
      container.style.top = '-9999px';
      container.style.left = '-9999px';
      container.style.width = '210mm';
      document.body.appendChild(container);

      const pageKeys = Object.keys(doc.pageResults).sort((a, b) => Number(a) - Number(b));
      
      for (let i = 0; i < pageKeys.length; i++) {
        setProgress(`Generating PDF: Page ${i + 1} of ${pageKeys.length}...`);
        await new Promise(resolve => setTimeout(resolve, 50));
        
        const pageHtml = doc.pageResults[Number(pageKeys[i])];
        
        const pageDiv = document.createElement('div');
        pageDiv.style.width = '210mm';
        pageDiv.style.minHeight = '297mm';
        pageDiv.style.backgroundColor = 'white';
        pageDiv.style.padding = '12mm';
        pageDiv.innerHTML = pageHtml;
        container.appendChild(pageDiv);
        
        const images = pageDiv.querySelectorAll('img');
        const imagePromises = Array.from(images).map(img => {
          if (img.complete) return Promise.resolve();
          return new Promise(resolve => {
            img.onload = resolve;
            img.onerror = resolve;
          });
        });
        await Promise.all(imagePromises);

        const canvas = await html2canvas(pageDiv, { 
          scale: 1.5,
          useCORS: true,
          logging: false
        });
        
        const imgData = canvas.toDataURL('image/jpeg', 0.95);
        
        if (i > 0) {
          pdf.addPage();
        }
        pdf.addImage(imgData, 'JPEG', 0, 0, 210, 297);
        
        container.removeChild(pageDiv);
      }
      
      setProgress('Saving PDF file...');
      await new Promise(resolve => setTimeout(resolve, 50));
      
      pdf.save(`${doc.name.replace(/\.[^/.]+$/, "")}_OCR.pdf`);
      document.body.removeChild(container);
      
    } catch (error) {
      console.error("Error generating PDF:", error);
      alert("Failed to generate PDF. The document might be too large.");
    } finally {
      setIsDownloading(false);
      setProgress('');
    }
  };

  const handleGenerateAllImages = async () => {
    const pageKeys = Object.keys(pageResults);
    if (pageKeys.length === 0) return;
    setProcessing(true);
    abortRef.current = false;
    
    try {
      for (const key of pageKeys) {
        if (abortRef.current) break;
        const i = Number(key);
        const html = pageResults[i];
        
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, 'text/html');
        const placeholders = doc.querySelectorAll('.ai-image-placeholder');
        
        if (placeholders.length > 0) {
          setProgress(`Generating images for page ${i + 1}...`);
          let pageUpdated = false;
          
          for (let j = 0; j < placeholders.length; j++) {
            if (abortRef.current) break;
            const el = placeholders[j] as HTMLElement;
            const desc = el.getAttribute('data-description') || el.innerText;
            
            // Show loading state in the placeholder
            el.innerHTML = `<div style="color: #4f46e5; font-weight: 500; display: flex; align-items: center; justify-content: center; gap: 8px;"><svg class="animate-spin h-5 w-5" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg> Generating...</div>`;
            setPageResults(prev => ({ ...prev, [i]: doc.body.innerHTML }));

            const imgBase64 = await generateImageForPlaceholder(desc);
            if (imgBase64) {
              const img = doc.createElement('img');
              img.src = imgBase64;
              img.style.width = '100%';
              img.style.borderRadius = '0.5rem';
              img.style.objectFit = 'cover';
              el.parentNode?.replaceChild(img, el);
            } else {
              el.innerHTML = `<span style="color: #ef4444; font-weight: 500;">Failed to generate image.</span>`;
            }
            pageUpdated = true;
          }
          
          if (pageUpdated) {
             setPageResults(prev => ({ ...prev, [i]: doc.body.innerHTML }));
          }
        }
      }
    } catch (error) {
       console.error('Error generating images:', error);
       alert('Failed to generate some images.');
    } finally {
       setProcessing(false);
       if (!abortRef.current) setProgress('');
    }
  };

  const handleConnectKey = async () => {
    if (window.aistudio?.openSelectKey) {
      try {
        await window.aistudio.openSelectKey();
        // We assume success and the environment variable will be updated
        setHasApiKey(true);
      } catch (err) {
        console.error("Failed to connect key:", err);
        setHasApiKey(false);
      }
    }
  };

  if (!hasApiKey) {
    return (
      <div className="min-h-screen bg-stone-50 flex flex-col items-center justify-center p-4">
        <div className="bg-white p-8 rounded-2xl shadow-xl max-w-md w-full text-center">
          <Key className="w-12 h-12 text-indigo-600 mx-auto mb-4" />
          <h1 className="text-2xl font-bold text-stone-900 mb-2">API Key Required</h1>
          <p className="text-stone-600 mb-6">
            To use the latest high-quality image generation model (Gemini 3.1 Flash Image Preview), you must connect your own Google Cloud API key with billing enabled.
            <br /><br />
            <a href="https://ai.google.dev/gemini-api/docs/billing" target="_blank" rel="noopener noreferrer" className="text-indigo-600 hover:underline">
              Learn more about billing
            </a>
          </p>
          <button
            onClick={handleConnectKey}
            className="w-full flex items-center justify-center space-x-2 bg-indigo-600 hover:bg-indigo-700 text-white px-6 py-3 rounded-xl font-medium transition-colors shadow-sm"
          >
            <Key className="w-5 h-5" />
            <span>Select API Key</span>
          </button>
        </div>
      </div>
    );
  }

  const handleSaveToLibrary = async () => {
    if (!file && images.length === 0) return;
    setIsSaving(true);
    try {
      const docName = file ? file.name : `Document_${new Date().toLocaleDateString()}`;
      await saveDocument(docName, images, pageResults);
      await loadLibrary();
      alert('Document saved to library successfully!');
    } catch (error) {
      console.error('Failed to save document:', error);
      alert('Failed to save document.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleLoadDocument = async (id: string) => {
    try {
      setProgress('Loading document from library...');
      const doc = await loadDocument(id);
      if (doc) {
        // Create a dummy file object for display purposes
        setFile(new File([], doc.name, { type: 'application/pdf' }));
        setImages(doc.images);
        setPageResults(doc.pageResults);
        setStartPage(1);
        setEndPage(doc.images.length);
        setIsLibraryOpen(false);
      }
    } catch (error) {
      console.error('Failed to load document:', error);
      alert('Failed to load document.');
    } finally {
      setProgress('');
    }
  };

  const handleDeleteDocument = async (id: string) => {
    if (window.confirm('Are you sure you want to delete this saved document?')) {
      await deleteDocument(id);
      await loadLibrary();
    }
  };

  const hasResults = Object.keys(pageResults).length > 0;
  
  // Check if current range is fully cached
  const currentStartIdx = Math.max(0, startPage - 1);
  const currentEndIdx = Math.min(images.length - 1, endPage - 1);
  let allCached = true;
  if (images.length > 0) {
    for (let i = currentStartIdx; i <= currentEndIdx; i++) {
      if (!pageResults[i]) {
        allCached = false;
        break;
      }
    }
  }

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900 font-sans">
      {/* Header - Hidden when printing */}
      <header className="bg-white border-b border-stone-200 py-6 px-4 sm:px-6 lg:px-8 print:hidden">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className="bg-emerald-100 p-2 rounded-lg">
              <FileText className="w-6 h-6 text-emerald-700" />
            </div>
            <h1 className="text-xl font-semibold tracking-tight">Amharic PDF OCR</h1>
          </div>
          <div className="flex items-center space-x-3">
            <button
              onClick={() => setIsLibraryOpen(true)}
              className="flex items-center space-x-2 bg-stone-100 hover:bg-stone-200 text-stone-700 px-4 py-2 rounded-lg transition-colors text-sm font-medium"
            >
              <Library className="w-4 h-4" />
              <span className="hidden sm:inline">Library</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto p-4 sm:p-6 lg:p-8">
        {/* Upload Section - Hidden when printing */}
        <div className="print:hidden mb-8">
          {!file ? (
            <div className="bg-white border-2 border-dashed border-stone-300 rounded-2xl p-12 text-center hover:border-emerald-500 transition-colors">
              <input
                type="file"
                id="file-upload"
                className="hidden"
                accept=".pdf,image/*"
                onChange={handleFileChange}
              />
              <label
                htmlFor="file-upload"
                className="cursor-pointer flex flex-col items-center justify-center space-y-4"
              >
                <div className="bg-stone-100 p-4 rounded-full">
                  <Upload className="w-8 h-8 text-stone-500" />
                </div>
                <div>
                  <p className="text-lg font-medium text-stone-900">Upload PDF or Image</p>
                  <p className="text-sm text-stone-500 mt-1">Supports .pdf, .png, .jpg</p>
                </div>
              </label>
            </div>
          ) : (
            <div className="bg-white border border-stone-200 rounded-2xl p-6 shadow-sm flex flex-col gap-6">
              {/* Top section: File info and Page range */}
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex items-center space-x-4 overflow-hidden">
                  <div className="bg-stone-100 p-3 rounded-lg shrink-0">
                    {file.type === 'application/pdf' ? (
                      <FileText className="w-6 h-6 text-stone-600" />
                    ) : (
                      <ImageIcon className="w-6 h-6 text-stone-600" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="font-medium text-stone-900 truncate">{file.name}</p>
                    <p className="text-sm text-stone-500">
                      {images.length > 0 ? `${images.length} page(s)` : 'Loading...'}
                    </p>
                  </div>
                </div>

                {images.length > 1 && (
                  <div className="flex items-center gap-2 text-sm text-stone-600 bg-stone-50 border border-stone-200 px-4 py-2 rounded-xl shrink-0">
                    <span className="font-medium">Pages:</span>
                    <input 
                      type="number" 
                      min={1} 
                      max={images.length} 
                      value={startPage} 
                      onChange={e => setStartPage(Number(e.target.value))}
                      className="w-14 text-center border border-stone-300 rounded-md p-1 focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none transition-all"
                      disabled={processing}
                    />
                    <span className="text-stone-400">to</span>
                    <input 
                      type="number" 
                      min={1} 
                      max={images.length} 
                      value={endPage} 
                      onChange={e => setEndPage(Number(e.target.value))}
                      className="w-14 text-center border border-stone-300 rounded-md p-1 focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none transition-all"
                      disabled={processing}
                    />
                  </div>
                )}
              </div>

              {/* Bottom section: Progress and Actions */}
              <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 pt-4 border-t border-stone-100">
                <div className="flex-1 w-full md:w-auto">
                  {progress && (
                    <div className="flex items-center gap-3 text-stone-600 bg-stone-50 px-4 py-2 rounded-lg border border-stone-200 w-fit">
                      {processing && <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />}
                      <span className="text-sm font-medium">{progress}</span>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2 w-full md:w-auto flex-wrap justify-end">
                  <button
                    onClick={() => {
                      setFile(null);
                      setImages([]);
                      setPageResults({});
                    }}
                    className="px-4 py-2 text-sm font-medium text-stone-600 bg-white border border-stone-200 hover:bg-stone-50 hover:text-stone-900 rounded-lg transition-colors"
                    disabled={processing}
                  >
                    Clear
                  </button>
                  
                  {!processing ? (
                    <button
                      onClick={() => handleProcess(allCached)}
                      disabled={images.length === 0}
                      className="flex items-center justify-center space-x-2 bg-stone-900 hover:bg-stone-800 text-white px-5 py-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {allCached && hasResults ? <span>Regenerate Selected</span> : <span>Extract Selected</span>}
                    </button>
                  ) : (
                    <button
                      onClick={stopProcessing}
                      className="flex items-center justify-center space-x-2 bg-red-600 hover:bg-red-700 text-white px-5 py-2 rounded-lg text-sm font-medium transition-colors"
                    >
                      <StopCircle className="w-4 h-4" />
                      <span>Stop</span>
                    </button>
                  )}

                  {hasResults && (
                    <button
                      onClick={handleSaveToLibrary}
                      disabled={processing || isSaving}
                      className="flex items-center justify-center space-x-2 bg-blue-600 hover:bg-blue-700 text-white px-5 py-2 rounded-lg text-sm font-medium transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                      <span>Save to Library</span>
                    </button>
                  )}

                  {hasResults && (
                    <button
                      onClick={handleGenerateAllImages}
                      disabled={processing}
                      className="flex items-center justify-center space-x-2 bg-purple-600 hover:bg-purple-700 text-white px-5 py-2 rounded-lg text-sm font-medium transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <Wand2 className="w-4 h-4" />
                      <span>Generate All Images</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Results Section */}
        <div ref={printRef} className="space-y-8 flex flex-col items-center">
          {hasResults && (
            <div className="w-full max-w-[210mm] bg-blue-50 border border-blue-200 text-blue-800 px-4 py-3 rounded-lg text-sm mb-4 print:hidden flex items-center justify-between">
              <span><strong>Tip:</strong> The pages below are fully editable! Click anywhere on the text to fix typos, change layout, or use Ctrl+B / Ctrl+I to format before downloading.</span>
            </div>
          )}
          {Object.entries(pageResults)
            .sort(([a], [b]) => Number(a) - Number(b))
            .map(([pageIndexStr, html]) => {
              const index = Number(pageIndexStr);
              return (
                <div
                  key={index}
                  className="bg-white shadow-xl print:shadow-none overflow-hidden relative pdf-page-container"
                  style={{ 
                    width: '210mm', 
                    minHeight: '297mm', 
                    pageBreakAfter: 'always' 
                  }}
                >
                  <div className="absolute top-0 right-0 bg-stone-100/80 px-3 py-1 text-xs font-medium text-stone-400 rounded-bl-lg print:hidden z-10">
                    Page {index + 1}
                  </div>
                  <div 
                    className="p-[12mm] print:p-0 w-full h-full generated-content outline-none focus:ring-2 focus:ring-emerald-500 transition-shadow"
                    dangerouslySetInnerHTML={{ __html: html }}
                    onClick={(e) => handlePageClick(e, index)}
                    contentEditable={!processing}
                    suppressContentEditableWarning={true}
                    onBlur={(e) => {
                      // Save manual edits back to state so they persist
                      const newHtml = e.currentTarget.innerHTML;
                      setPageResults(prev => ({ ...prev, [index]: newHtml }));
                    }}
                  />
                </div>
              );
            })}
        </div>
      </main>

      {/* Library Modal */}
      {isLibraryOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[80vh] flex flex-col overflow-hidden">
            <div className="p-6 border-b border-stone-200 flex items-center justify-between bg-stone-50">
              <div className="flex items-center space-x-3">
                <Library className="w-6 h-6 text-stone-700" />
                <h2 className="text-xl font-semibold text-stone-900">Document Library</h2>
              </div>
              <button onClick={() => setIsLibraryOpen(false)} className="p-2 hover:bg-stone-200 rounded-full transition-colors">
                <X className="w-5 h-5 text-stone-500" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto flex-1 bg-stone-50/50">
              {savedDocs.length === 0 ? (
                <div className="text-center py-12">
                  <FolderOpen className="w-12 h-12 text-stone-300 mx-auto mb-4" />
                  <p className="text-stone-500 font-medium">No saved documents yet.</p>
                  <p className="text-stone-400 text-sm mt-1">Extract a document and click "Save to Library" to see it here.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {savedDocs.map(doc => (
                    <div key={doc.id} className="bg-white border border-stone-200 rounded-xl p-4 flex items-center justify-between hover:border-emerald-300 transition-colors shadow-sm">
                      <div className="min-w-0 flex-1 pr-4">
                        <h3 className="font-medium text-stone-900 truncate">{doc.name}</h3>
                        <div className="flex items-center text-xs text-stone-500 mt-1 space-x-3">
                          <span>{new Date(doc.createdAt).toLocaleString()}</span>
                          <span>•</span>
                          <span>{doc.pageCount} extracted page(s)</span>
                        </div>
                      </div>
                      <div className="flex items-center space-x-2 shrink-0">
                        <button
                          onClick={() => handleLibraryDownloadPdf(doc.id)}
                          className="px-4 py-2 bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-lg text-sm font-medium transition-colors flex items-center space-x-1"
                          title="Download PDF"
                        >
                          <Download className="w-4 h-4" />
                          <span className="hidden sm:inline">PDF</span>
                        </button>
                        <button
                          onClick={() => handleLoadDocument(doc.id)}
                          className="px-4 py-2 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 rounded-lg text-sm font-medium transition-colors"
                        >
                          Load
                        </button>
                        <button
                          onClick={() => handleDeleteDocument(doc.id)}
                          className="p-2 text-stone-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                          title="Delete"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
