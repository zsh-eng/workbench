// Per open document. Scrolling does not require a React render.
export class ReadingPosition {
  comment?: string;
  comments?: ReadingPosition;
  showingComments = false;
  showComments(value: boolean) {
    this.showingComments = value;
    if (value) this.comments ??= new ReadingPosition();
  }
  rememberComment(id?: string) {
    this.comment = id;
  }
  search?: DocumentSearch;
  rememberSearch(search: DocumentSearch) {
    this.search = search;
  }

  top?: number;
  anchor?: number;
  head?: number;
  remember(top: number, anchor?: number, head?: number) {
    this.top = top;
    if (anchor !== undefined) {
      this.anchor = anchor;
      this.head = head;
    }
  }
}

export interface DocumentSearch {
  open: boolean;
  query: string;
  options: { matchCase?: boolean; wholeWord?: boolean; regex?: boolean };
  /** The match that the reader stepped to. Before a step: the first one from the row `from`. */
  hit?: number;
  from: number;
  /** Counts the reader's moves: the page goes to the match for each. */
  go: number;
  /** Counts the times that the bar took the focus. */
  asked: number;
}
