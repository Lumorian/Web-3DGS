import React from 'react';
import { useTranslation } from '../../../i18n';
import './Footer.css';

const Footer: React.FC = () => {
  const { t } = useTranslation();
  return (
    <footer className="enterprise-footer">
      <div className="footer-grid">
        {/* 品牌栏 */}
        <div className="footer-brand">
          <a href="/" className="footer-logo">
            <span className="logo-icon">3</span>
            Web3D Studio
          </a>
          <p className="footer-description">{t.footer.brandDesc}</p>
          <div className="footer-social">
            <a href="https://github.com" target="_blank" rel="noopener" title="GitHub">GH</a>
            <a href="#" title="Twitter">TW</a>
            <a href="#" title="Discord">DC</a>
            <a href="#" title="Email">@</a>
          </div>
        </div>

        {/* 产品 */}
        <div className="footer-column">
          <h4>{t.footer.product}</h4>
          <ul className="footer-links">
            <li><a href="/gallery">{t.footer.linkGallery}</a></li>
            <li><a href="/showcase">{t.footer.linkShowcase}</a></li>
            <li><a href="/upload">{t.footer.linkUpload}</a></li>
            <li><a href="/pricing">{t.footer.linkPricing}</a></li>
          </ul>
        </div>

        {/* 资源 */}
        <div className="footer-column">
          <h4>{t.footer.resource}</h4>
          <ul className="footer-links">
            <li><a href="/docs">{t.footer.linkDocs}</a></li>
            <li><a href="/api">{t.footer.linkApi}</a></li>
            <li><a href="/tutorials">{t.footer.linkTutorials}</a></li>
            <li><a href="/blog">{t.footer.linkBlog}</a></li>
          </ul>
        </div>

        {/* 公司 */}
        <div className="footer-column">
          <h4>{t.footer.company}</h4>
          <ul className="footer-links">
            <li><a href="/about">{t.footer.linkAbout}</a></li>
            <li><a href="/contact">{t.footer.linkContact}</a></li>
            <li><a href="/careers">{t.footer.linkCareers}</a></li>
            <li><a href="/privacy">{t.footer.linkPrivacy}</a></li>
          </ul>
        </div>
      </div>

      {/* 底部栏 */}
      <div className="footer-bottom">
        <span>&copy; {new Date().getFullYear()} Web3D Studio. All rights reserved.</span>
        <div className="footer-bottom-links">
          <a href="/terms">{t.footer.linkTerms}</a>
          <a href="/privacy">{t.footer.linkPrivacy}</a>
          <a href="/cookies">{t.footer.linkCookies}</a>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
