// src/components/TahawolTagsSelect.tsx
// Creatable Multi-Select Combobox exclusively for Digital Transformation ("التحول الرقمي") Follow-Up Tags

import React, { useState, useMemo, useRef, useEffect } from 'react';
import { Tag, Plus, X, Check, ChevronDown } from 'lucide-react';

export interface TahawolTagsSelectProps {
  value: string[];
  onChange: (nextTags: string[]) => void;
  availableTags: string[];
  disabled?: boolean;
  label?: string;
  placeholder?: string;
}

export const TahawolTagsSelect: React.FC<TahawolTagsSelectProps> = ({
  value,
  onChange,
  availableTags,
  disabled = false,
  label = 'وسوم / مجموعات المتابعة (Follow-Up Tags)',
  placeholder = 'اختر وسماً أو اكتب اسماً جديداً واضغط Enter...',
}) => {
  const [inputValue, setInputValue] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selectedTags = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const t of value || []) {
      const cleaned = String(t || '').replace(/\s+/g, ' ').trim();
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(cleaned);
    }
    return out;
  }, [value]);

  const selectedKeySet = useMemo(
    () => new Set(selectedTags.map((t) => t.toLowerCase())),
    [selectedTags]
  );

  // Merge availableTags + currently selectedTags so newly created tags stay visible in the dropdown
  const allOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of [...availableTags, ...selectedTags]) {
      const cleaned = String(t || '').replace(/\s+/g, ' ').trim();
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (!map.has(key)) map.set(key, cleaned);
    }
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b, 'ar'));
  }, [availableTags, selectedTags]);

  const trimmedInput = inputValue.replace(/\s+/g, ' ').trim();

  const filteredOptions = useMemo(() => {
    if (!trimmedInput) return allOptions;
    const q = trimmedInput.toLowerCase();
    return allOptions.filter((opt) => opt.toLowerCase().includes(q));
  }, [allOptions, trimmedInput]);

  const exactMatchExists = useMemo(() => {
    if (!trimmedInput) return true;
    const q = trimmedInput.toLowerCase();
    return allOptions.some((opt) => opt.toLowerCase() === q);
  }, [allOptions, trimmedInput]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const addTag = (rawTag: string) => {
    if (disabled) return;
    const cleaned = rawTag.replace(/\s+/g, ' ').trim();
    if (!cleaned) return;
    const key = cleaned.toLowerCase();
    if (!selectedKeySet.has(key)) {
      onChange([...selectedTags, cleaned]);
    }
    setInputValue('');
    inputRef.current?.focus();
  };

  const toggleTag = (tag: string) => {
    if (disabled) return;
    const key = tag.toLowerCase();
    if (selectedKeySet.has(key)) {
      onChange(selectedTags.filter((t) => t.toLowerCase() !== key));
    } else {
      onChange([...selectedTags, tag]);
    }
  };

  const removeTag = (tag: string) => {
    if (disabled) return;
    const key = tag.toLowerCase();
    onChange(selectedTags.filter((t) => t.toLowerCase() !== key));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (trimmedInput) {
        addTag(trimmedInput);
      }
    } else if (e.key === 'Backspace' && !inputValue && selectedTags.length > 0) {
      removeTag(selectedTags[selectedTags.length - 1]);
    } else if (e.key === 'Escape') {
      setIsOpen(false);
    }
  };

  return (
    <div ref={containerRef} className="relative" dir="rtl">
      {label && (
        <label className="font-bold text-indigo-900 flex items-center gap-1.5 mb-1.5 text-xs">
          <Tag className="w-3.5 h-3.5 text-indigo-600" />
          <span>{label}</span>
          {selectedTags.length > 0 && (
            <span className="text-[10px] font-mono bg-indigo-100 text-indigo-800 px-1.5 py-0.5 rounded-full">
              {selectedTags.length}
            </span>
          )}
        </label>
      )}

      {/* Selected pills + creatable input */}
      <div
        onClick={() => {
          if (!disabled) {
            setIsOpen(true);
            inputRef.current?.focus();
          }
        }}
        className={`w-full min-h-[42px] bg-white border rounded-xl px-2.5 py-1.5 flex flex-wrap items-center gap-1.5 transition-all ${
          disabled
            ? 'bg-slate-100 border-slate-200 cursor-not-allowed opacity-70'
            : isOpen
              ? 'border-indigo-500 ring-2 ring-indigo-200/70 cursor-text'
              : 'border-indigo-200 hover:border-indigo-400 cursor-text'
        }`}
      >
        {selectedTags.map((tag) => (
          <span
            key={tag}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-indigo-100 text-indigo-900 border border-indigo-200 shadow-2xs"
          >
            <Tag className="w-2.5 h-2.5 text-indigo-600 shrink-0" />
            <span>{tag}</span>
            {!disabled && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  removeTag(tag);
                }}
                className="hover:bg-indigo-200/80 text-indigo-700 rounded-full p-0.5 transition cursor-pointer"
                title={`إزالة الوسم: ${tag}`}
              >
                <X className="w-2.5 h-2.5" />
              </button>
            )}
          </span>
        ))}

        <div className="flex-1 min-w-[160px] flex items-center gap-1">
          <input
            ref={inputRef}
            type="text"
            value={inputValue}
            disabled={disabled}
            onFocus={() => setIsOpen(true)}
            onChange={(e) => {
              setInputValue(e.target.value);
              setIsOpen(true);
            }}
            onKeyDown={handleKeyDown}
            placeholder={selectedTags.length === 0 ? placeholder : 'إضافة وسم آخر...'}
            className="flex-1 bg-transparent text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none py-0.5"
          />

          {!disabled && trimmedInput && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                addTag(trimmedInput);
              }}
              className="px-2 py-0.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold flex items-center gap-0.5 shrink-0 cursor-pointer transition"
              title="إضافة هذا الوسم للموقع"
            >
              <Plus className="w-3 h-3" />
              <span>إضافة</span>
            </button>
          )}

          {!disabled && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsOpen((prev) => !prev);
              }}
              className="p-0.5 text-slate-400 hover:text-indigo-600 cursor-pointer transition"
              title="فتح قائمة الوسوم"
            >
              <ChevronDown className={`w-4 h-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
            </button>
          )}
        </div>
      </div>

      {/* Dropdown options list */}
      {isOpen && !disabled && (
        <div className="absolute z-40 mt-1.5 w-full bg-white border border-indigo-200 rounded-xl shadow-lg max-h-56 overflow-y-auto py-1">
          {trimmedInput && !exactMatchExists && (
            <button
              type="button"
              onClick={() => addTag(trimmedInput)}
              className="w-full px-3 py-2 text-right text-xs font-bold text-indigo-800 bg-indigo-50/70 hover:bg-indigo-100 flex items-center gap-2 border-b border-indigo-100 cursor-pointer transition"
            >
              <Plus className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
              <span>إضافة وسم جديد: &ldquo;{trimmedInput}&rdquo;</span>
            </button>
          )}

          {filteredOptions.length === 0 ? (
            <div className="px-3 py-2.5 text-[11px] text-slate-400 text-center">
              {trimmedInput
                ? 'اضغط Enter أو "+ إضافة" لإنشاء هذا الوسم الجديد'
                : 'لا توجد وسوم مسجلة بعد — اكتب اسماً جديداً لإضافته'}
            </div>
          ) : (
            filteredOptions.map((opt) => {
              const isSelected = selectedKeySet.has(opt.toLowerCase());
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => toggleTag(opt)}
                  className={`w-full px-3 py-1.5 text-right text-xs flex items-center justify-between gap-2 cursor-pointer transition ${
                    isSelected
                      ? 'bg-indigo-50 text-indigo-900 font-bold'
                      : 'text-slate-700 hover:bg-slate-50 font-medium'
                  }`}
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <Tag className={`w-3 h-3 shrink-0 ${isSelected ? 'text-indigo-600' : 'text-slate-400'}`} />
                    <span className="truncate">{opt}</span>
                  </span>
                  {isSelected && <Check className="w-3.5 h-3.5 text-indigo-600 shrink-0" />}
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
