const fail=()=>Object.assign(Error('publisher_layout_changed'),{code:'publisher_layout_changed',status:502});
export const historyExtraUrl='https://www.historyextra.com/magazines/';
export const economistNewsstandUrl='https://www.newsstand.co.uk/196-business-and-finance-magazines/256-subscribe-to-economist-magazine-subscription.aspx';
const strip=s=>s.replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/g,' ').replace(/\s+/g,' ').trim();
export function historyExtraIssues(html,parseDate){
 // Each visible cover heading must agree with its adjacent publisher issue link.
 if(!/<title[^>]*>[^<]*HistoryExtra/i.test(html))throw fail();
 const issues=[];
 for(const match of html.matchAll(/<h3\b[^>]*>((?:(?!<\/?h3\b)[\s\S]){0,300})<\/h3>((?:(?!<h3\b)[\s\S]){0,1800}?)<a\b[^>]*href=["'](https:\/\/www\.historyextra\.com\/magazine-issue\/([a-z0-9-]+)\/)["']/gi)){
  const label=strip(match[1]),date=/^Christmas \d{4}$/.test(label)?{coverDate:null,datePrecision:'season'}:parseDate(label);if(!['month','season'].includes(date.datePrecision)||label.toLowerCase().replace(/ /g,'-')!==match[4])continue;
  issues.push({sourceIssueId:match[4],sourceUrl:match[3],coverLabel:label,number:null,...date,kind:'regular',onSaleDate:null});if(issues.length===100)break;
 }
 // Older year pages put the caption immediately after each cover image.
 for(const match of html.matchAll(/<a\b[^>]*href=["'](https:\/\/www\.historyextra\.com\/magazine-issue\/([a-z0-9-]+)\/)["'][^>]*>(?:(?!<a\b)[\s\S]){0,18000}?<\/a>(?:(?!<a\b|<h3\b)[\s\S]){0,900}?<h3\b[^>]*>((?:(?!<\/?h3\b)[\s\S]){0,300})<\/h3>/gi)){
  const label=strip(match[3]),date=/^Christmas \d{4}$/.test(label)?{coverDate:null,datePrecision:'season'}:parseDate(label);if(!['month','season'].includes(date.datePrecision)||label.toLowerCase().replace(/ /g,'-')!==match[2])continue;
  issues.push({sourceIssueId:match[2],sourceUrl:match[1],coverLabel:label,number:null,...date,kind:'regular',onSaleDate:null});if(issues.length>=100)break;
 }
 if(!issues.length)throw fail();return [...new Map(issues.map(v=>[v.sourceIssueId,v])).values()];
}
function britishDate(value){const m=/^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);if(!m)return null;const date=`${m[3]}-${m[2]}-${m[1]}`;return Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date?date:null;}
export function economistNewsstandIssues(html){
 if(!/<h1\b[^>]*>\s*Economist Magazine\s*<\/h1>/i.test(html)||!html.includes('data-magazine-id="256"'))throw fail();
 const section=html.match(/<p\b[^>]*>\s*Current Issue\s*<\/p>\s*<div\b[^>]*class=["'][^"']*\bissue_info\b[^"']*["'][^>]*>([\s\S]{0,1000}?)<\/div>/i),text=section&&strip(section[1]);
 const dates=text&&/^(\d{2}\/\d{2}\/\d{4})\s*,\s*released\s+(\d{2}\/\d{2}\/\d{4})(?:\s|$)/i.exec(text);
 if(!dates||!britishDate(dates[1])||!britishDate(dates[2]))throw fail();
 return [{sourceIssueId:britishDate(dates[1]),sourceUrl:economistNewsstandUrl,coverLabel:dates[1],number:null,coverDate:britishDate(dates[1]),datePrecision:'day',kind:'regular',onSaleDate:britishDate(dates[2])}];
}
