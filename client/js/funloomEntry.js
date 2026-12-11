/**
 * /login?funloom=1 的去向。
 * account 为 null 表示没有可用凭证。
 * hall：进大厅。funloom：清掉当前登录并拉起 Funloom。
 * blocked：Funloom 账号已被禁止登录。login：留在普通登录页。
 */
export function decideFunloomEntry({ forceFunloom, account }) {
  if (forceFunloom) {
    if (account && account.funloomLinked) {
      return account.loginBanned ? 'blocked' : 'hall';
    }
    return 'funloom';
  }
  return account ? 'hall' : 'login';
}
