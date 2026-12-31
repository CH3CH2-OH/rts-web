/** 手机页把 /assets/ 转到 /m/assets/，电脑页不加载这个脚本。 */

(function () {
  function rewriteMapRasterToWebp(value) {
    return String(value == null ? '' : value).replace(
      /(\/m\/assets\/map\/[^?"'\s)]+)\.(png|jpe?g)(?=$|[?"'\s),])/gi,
      '$1.webp',
    );
  }

  function rewriteAssetText(value) {
    return rewriteMapRasterToWebp(
      String(value == null ? '' : value).replace(/(^|["'(\s,])\/assets\//g, '$1/m/assets/'),
    );
  }

  function rewriteAssetUrl(value) {
    const text = String(value == null ? '' : value);
    if (text.startsWith('/assets/')) return rewriteMapRasterToWebp('/m' + text);
    return rewriteMapRasterToWebp(
      rewriteAssetText(text).replace(/^(https?:\/\/[^/]+)\/assets\//, '$1/m/assets/'),
    );
  }

  window.rtsMobileAssets = { rewriteAssetText, rewriteAssetUrl };

  const imgSrc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  if (imgSrc && imgSrc.set) {
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      configurable: true,
      enumerable: imgSrc.enumerable,
      get: imgSrc.get,
      set(value) {
        imgSrc.set.call(this, rewriteAssetUrl(value));
      },
    });
  }

  const mediaSrc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
  if (mediaSrc && mediaSrc.set) {
    Object.defineProperty(HTMLMediaElement.prototype, 'src', {
      configurable: true,
      enumerable: mediaSrc.enumerable,
      get: mediaSrc.get,
      set(value) {
        mediaSrc.set.call(this, rewriteAssetUrl(value));
      },
    });
  }

  const setAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    const key = String(name || '').toLowerCase();
    if (key === 'src' || key === 'href' || key === 'style') {
      return setAttribute.call(this, name, rewriteAssetText(value));
    }
    return setAttribute.call(this, name, value);
  };

  const innerHtml = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
  if (innerHtml && innerHtml.set) {
    Object.defineProperty(Element.prototype, 'innerHTML', {
      configurable: true,
      enumerable: innerHtml.enumerable,
      get: innerHtml.get,
      set(value) {
        innerHtml.set.call(this, rewriteAssetText(value));
      },
    });
  }

  const insertAdjacentHTML = Element.prototype.insertAdjacentHTML;
  Element.prototype.insertAdjacentHTML = function (position, text) {
    return insertAdjacentHTML.call(this, position, rewriteAssetText(text));
  };

  const setProperty = CSSStyleDeclaration.prototype.setProperty;
  CSSStyleDeclaration.prototype.setProperty = function (name, value, priority) {
    return setProperty.call(this, name, rewriteAssetText(value), priority);
  };

  for (const prop of ['backgroundImage', 'background']) {
    Object.defineProperty(CSSStyleDeclaration.prototype, prop, {
      configurable: true,
      enumerable: true,
      get() {
        return this.getPropertyValue(prop === 'backgroundImage' ? 'background-image' : 'background');
      },
      set(value) {
        this.setProperty(prop === 'backgroundImage' ? 'background-image' : 'background', value);
      },
    });
  }

  const cssText = Object.getOwnPropertyDescriptor(CSSStyleDeclaration.prototype, 'cssText');
  if (cssText && cssText.set) {
    Object.defineProperty(CSSStyleDeclaration.prototype, 'cssText', {
      configurable: true,
      enumerable: cssText.enumerable,
      get: cssText.get,
      set(value) {
        cssText.set.call(this, rewriteAssetText(value));
      },
    });
  }

  const rewriteStyleAttr = (node) => {
    if (!node || node.nodeType !== 1) return;
    const style = node.getAttribute && node.getAttribute('style');
    if (style && style.includes('/assets/') && !style.includes('/m/assets/')) {
      setAttribute.call(node, 'style', rewriteAssetText(style));
    }
  };

  const startObserver = () => {
    const root = document.documentElement;
    if (!root) return;
    rewriteStyleAttr(root);
    new MutationObserver((records) => {
      for (const rec of records) {
        if (rec.type === 'attributes') rewriteStyleAttr(rec.target);
        for (const node of rec.addedNodes || []) rewriteStyleAttr(node);
      }
    }).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] });
  };

  if (document.documentElement) startObserver();
  else document.addEventListener('DOMContentLoaded', startObserver, { once: true });
})();
