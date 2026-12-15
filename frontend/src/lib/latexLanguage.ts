/**
 * Monaco LaTeX Language Definition & Intelligent Autocomplete
 * Loaded lazily alongside LaTeX Studio only.
 */

export function registerLatexLanguage(monaco: any): void {
  if (monaco.languages.getLanguages().some((lang: any) => lang.id === 'latex')) {
    return;
  }

  monaco.languages.register({ id: 'latex' });

  monaco.languages.setMonarchTokensProvider('latex', {
    defaultToken: '',
    tokenPostfix: '.tex',
    tokenizer: {
      root: [
        [/%.*$/, 'comment'],
        [/\\(?:begin|end)\{[^}]*\}/, 'keyword'],
        [/\\(?:documentclass|usepackage|section|subsection|subsubsection|chapter|title|author|date|maketitle|include|input|bibliography|bibliographystyle|label|ref|cite)\b/, 'keyword'],
        [/\\[a-zA-Z@]+/, 'tag'],
        [/\$\$/, 'string', '@displaymath'],
        [/\$/, 'string', '@inlinemath'],
        [/[{}[\]]/, 'delimiter.bracket'],
      ],
      inlinemath: [
        [/\$/, 'string', '@pop'],
        [/\\[a-zA-Z]+/, 'variable'],
        [/[^$\\]+/, 'string'],
      ],
      displaymath: [
        [/\$\$/, 'string', '@pop'],
        [/\\[a-zA-Z]+/, 'variable'],
        [/[^$\\]+/, 'string'],
      ],
    },
  });

  monaco.languages.registerCompletionItemProvider('latex', {
    triggerCharacters: ['\\', '{'],
    provideCompletionItems: (model: any, position: any) => {
      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };
      const CompletionKind = monaco.languages.CompletionItemKind;
      const InsertRule = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;

      const suggestions = [
        {
          label: '\\begin{...}',
          kind: CompletionKind.Snippet,
          insertText: '\\begin{${1:environment}}\n\t$0\n\\end{${1:environment}}',
          insertTextRules: InsertRule,
          documentation: 'LaTeX environment block',
          range,
        },
        {
          label: '\\section{...}',
          kind: CompletionKind.Keyword,
          insertText: '\\section{${1:Title}}',
          insertTextRules: InsertRule,
          documentation: 'Create a numbered section',
          range,
        },
        {
          label: '\\subsection{...}',
          kind: CompletionKind.Keyword,
          insertText: '\\subsection{${1:Subtitle}}',
          insertTextRules: InsertRule,
          documentation: 'Create a numbered subsection',
          range,
        },
        {
          label: '\\usepackage{...}',
          kind: CompletionKind.Keyword,
          insertText: '\\usepackage{${1:amsmath}}',
          insertTextRules: InsertRule,
          documentation: 'Import a LaTeX package',
          range,
        },
        {
          label: '\\frac{a}{b}',
          kind: CompletionKind.Function,
          insertText: '\\frac{${1:numerator}}{${2:denominator}}',
          insertTextRules: InsertRule,
          documentation: 'Fraction in math mode',
          range,
        },
        {
          label: '\\begin{equation}',
          kind: CompletionKind.Snippet,
          insertText: '\\begin{equation}\n\t${1:E = mc^2}\n\\end{equation}',
          insertTextRules: InsertRule,
          documentation: 'Numbered equation environment',
          range,
        },
        {
          label: '\\begin{itemize}',
          kind: CompletionKind.Snippet,
          insertText: '\\begin{itemize}\n\t\\item ${1:First item}\n\\end{itemize}',
          insertTextRules: InsertRule,
          documentation: 'Bulleted list',
          range,
        },
        {
          label: '\\textbf{...}',
          kind: CompletionKind.Function,
          insertText: '\\textbf{${1:bold text}}',
          insertTextRules: InsertRule,
          documentation: 'Bold text',
          range,
        },
        {
          label: '\\emph{...}',
          kind: CompletionKind.Function,
          insertText: '\\emph{${1:emphasized text}}',
          insertTextRules: InsertRule,
          documentation: 'Italic / emphasized text',
          range,
        },
      ];
      return { suggestions };
    },
  });
}
