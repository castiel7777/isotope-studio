import "./Header.css";

function Header() {
  return (
    <header className="site-header">
      <a href="/" className="brand">
        <img src="/assets/brand/vsr.png" alt="ვინ? სად? როგორ?" />
        <span>ვინ? სად? როგორ?</span>
      </a>

      <nav className="nav-links">
        <a href="#about">თამაშის შესახებ</a>
        <a href="#modes">რეჟიმები</a>
        <a href="#start">დაწყება</a>
      </nav>
    </header>
  );
}

export default Header;